/**
 * 数据管控审计子模块 API 集成测试（真实 MySQL）
 *
 * 覆盖：变更审计统计、操作日志统计、权限总览（角色/权限点/数据范围/资产覆盖）
 * 重点校验：统计口径与列表一致、分组求和等于总数、数据范围资产覆盖与库内一致。
 *
 * 启用方式：
 *   $env:DG_TEST_DB='1'
 *   $env:DG_DB_HOST='127.0.0.1'; $env:DG_DB_PORT='13306'
 *   $env:DG_DB_USER='root'; $env:DG_DB_PASSWORD='root_pass'; $env:DG_DB_NAME='itop_dg_test'
 *   npx vitest run server/__tests__/audit.api.test.js --pool=forks --poolOptions.forks.singleFork
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runMigrations } = require('../governance/migrate.js');
const { query, closePool } = require('../governance/db.js');

const enabled = process.env.DG_TEST_DB === '1';
const stamp = Date.now().toString(36).toUpperCase();
const DC = `DC-AUDIT-${stamp}`;
const CAB = `CAB-AUDIT-${stamp}`;
const USER = `audit_user_${stamp.toLowerCase()}`;

const adminHeaders = {
  'X-DG-User': 'audit_tester',
  'X-DG-Role': 'admin',
  'content-type': 'application/json',
};

let server;
let base = '';
let scopeId = 0;

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { ...adminHeaders, ...(options.headers || {}) },
  });
  return { status: response.status, body: await response.json() };
}

function sumValues(map) {
  return Object.values(map || {}).reduce((acc, value) => acc + Number(value), 0);
}

describe.skipIf(!enabled)('数据管控审计与权限（集成）', () => {
  beforeAll(async () => {
    await runMigrations();
    const app = createApp({ skipMock: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1`;

    // 准备机房/机柜/服务器/网络设备资产，用于校验数据范围的资产覆盖口径
    // 口径约定：服务器与网络设备均 entity_type='device'，通过 itop_class 区分；
    // 设备若缺 datacenter_code，则按 cabinet_code 关联机柜归因到机房。
    const assets = [
      { code: CAB, name: '审计机柜', type: 'cabinet', cls: 'Rack', dc: DC, cab: null },
      { code: `srv-a-${stamp}`, name: '审计服务器A', type: 'device', cls: 'Server', dc: DC, cab: CAB },
      { code: `srv-b-${stamp}`, name: '审计服务器B', type: 'device', cls: 'Server', dc: DC, cab: CAB },
      { code: `sw-a-${stamp}`, name: '审计交换机', type: 'device', cls: 'NetworkDevice', dc: DC, cab: CAB },
      // 仅有机柜归属、无机房字段的设备，应通过机柜归因到本机房
      { code: `srv-c-${stamp}`, name: '审计服务器C', type: 'device', cls: 'Server', dc: null, cab: CAB },
      // 既无机房也无机柜的设备，应计入 unboundDevices
      { code: `srv-x-${stamp}`, name: '游离服务器', type: 'device', cls: 'Server', dc: null, cab: null },
    ];
    for (const item of assets) {
      await query(
        `INSERT INTO dg_asset
           (asset_code, asset_name, entity_type, itop_class, external_id,
            datacenter_code, cabinet_code, quality_status, create_time, update_time, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'unchecked', NOW(), NOW(), 0)`,
        [item.code, item.name, item.type, item.cls, item.code, item.dc, item.cab],
      );
    }

    // 通过真实写接口产生变更审计（user_scope 创建/删除 + 角色授权更新）
    const created = await call('/user-scopes', {
      method: 'POST',
      body: JSON.stringify({ username: USER, scopeType: 'datacenter', scopeValue: DC }),
    });
    expect(created.status).toBe(200);
    scopeId = created.body.data.id;

    const roles = await call('/roles');
    const viewer = roles.body.data.find((row) => row.roleCode === 'viewer');
    if (viewer) {
      await call(`/roles/${viewer.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({ permCodes: viewer.permissions.filter((code) => code !== '*') }),
      });
    }
  }, 120000);

  afterAll(async () => {
    if (scopeId) {
      await query('DELETE FROM dg_user_scope WHERE id = ?', [scopeId]);
    }
    await query('DELETE FROM dg_asset WHERE external_id LIKE ?', [`%${stamp}%`]);
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closePool();
  });

  it('变更审计统计与列表口径一致，分组求和等于总数', async () => {
    const [stats, list] = await Promise.all([
      call('/changes/stats'),
      call('/changes?page=1&pageSize=1'),
    ]);
    expect(stats.status).toBe(200);
    const data = stats.body.data;
    expect(data.total).toBe(list.body.data.total);
    expect(sumValues(data.byBizType)).toBe(data.total);
    expect(sumValues(data.byChangeType)).toBe(data.total);
    expect(Array.isArray(data.last7Days)).toBe(true);
  });

  it('变更统计支持业务类型过滤且与列表一致', async () => {
    const [stats, list] = await Promise.all([
      call('/changes/stats?bizType=user_scope'),
      call('/changes?bizType=user_scope&page=1&pageSize=1'),
    ]);
    expect(stats.body.data.total).toBe(list.body.data.total);
    expect(stats.body.data.total).toBeGreaterThanOrEqual(1);
    expect(Object.keys(stats.body.data.byBizType)).toEqual(['user_scope']);
  });

  it('操作日志统计口径自洽（成功率 = 成功数 / 总数）', async () => {
    const [stats, list] = await Promise.all([
      call('/operation-logs/stats'),
      call('/operation-logs?page=1&pageSize=1'),
    ]);
    expect(stats.status).toBe(200);
    const data = stats.body.data;
    expect(data.total).toBe(list.body.data.total);
    expect(sumValues(data.byResult)).toBe(data.total);
    const success = Number(data.byResult.success || 0);
    const expected = data.total > 0 ? Number(((success / data.total) * 100).toFixed(2)) : 0;
    expect(data.successRate).toBe(expected);
  });

  it('权限总览与角色/权限点列表一致', async () => {
    const [overview, roles, perms] = await Promise.all([
      call('/permissions/overview'),
      call('/roles'),
      call('/permissions'),
    ]);
    expect(overview.status).toBe(200);
    const data = overview.body.data;
    expect(data.roleCount).toBe(roles.body.data.length);
    expect(data.permissionCount).toBe(perms.body.data.length);
    const expectedAssignments = roles.body.data.reduce(
      (acc, role) => acc + role.permissions.length,
      0,
    );
    expect(data.assignmentCount).toBe(expectedAssignments);
    expect(data.permissionMatrix.length).toBe(perms.body.data.length);
    expect(data.unknownRoles).toEqual([]);
  });

  it('数据范围资产覆盖与库内资产分布一致（含机柜归因）', async () => {
    const [overview, rows] = await Promise.all([
      call('/permissions/overview'),
      query(
        `SELECT COUNT(*) AS total,
                COUNT(DISTINCT a.cabinet_code) AS cabinets,
                SUM(CASE WHEN a.entity_type='device' AND a.itop_class='Server' THEN 1 ELSE 0 END) AS servers,
                SUM(CASE WHEN a.itop_class='NetworkDevice' THEN 1 ELSE 0 END) AS networks
           FROM dg_asset a
           LEFT JOIN dg_asset c
             ON c.asset_code = a.cabinet_code AND c.entity_type='cabinet' AND c.deleted = 0
          WHERE a.deleted = 0 AND COALESCE(a.datacenter_code, c.datacenter_code) = ?`,
        [DC],
      ),
    ]);
    const coverage = overview.body.data.scopeCoverage.find((row) => row.scopeValue === DC);
    expect(coverage).toBeTruthy();
    expect(coverage.total).toBe(Number(rows[0].total));
    expect(coverage.cabinets).toBe(Number(rows[0].cabinets));
    expect(coverage.servers).toBe(Number(rows[0].servers));
    expect(coverage.networks).toBe(Number(rows[0].networks));
    // 3 台服务器 = 2 台直挂机房 + 1 台经机柜归因；1 台网络设备；1 个机柜实体
    expect(coverage.servers).toBe(3);
    expect(coverage.networks).toBe(1);
    expect(coverage.cabinets).toBe(1);
    expect(coverage.total).toBe(5);
    // 游离设备（无机房、无机柜）应被单独统计
    expect(overview.body.data.unboundDevices).toBeGreaterThanOrEqual(1);
  });

  it('变更详情可回放前后快照', async () => {
    const list = await call('/changes?bizType=user_scope&page=1&pageSize=1');
    const id = list.body.data.list[0]?.id;
    expect(id).toBeTruthy();
    const detail = await call(`/changes/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.bizType).toBe('user_scope');
    expect(detail.body.data.after || detail.body.data.before).toBeTruthy();
  });
});
