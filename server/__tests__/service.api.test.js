/**
 * S3 台账、导出、变更审计与操作日志 API 集成测试
 *
 * 需要真实 MySQL，默认跳过。启用方式：
 *   $env:DG_TEST_DB='1'
 *   $env:DG_DB_HOST='127.0.0.1'; $env:DG_DB_PORT='13306'
 *   $env:DG_DB_USER='root'; $env:DG_DB_PASSWORD='root_pass'; $env:DG_DB_NAME='itop_dg'
 *   npx vitest run server/__tests__/service.api.test.js --no-file-parallelism
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runMigrations } = require('../governance/migrate.js');
const { query, closePool } = require('../governance/db.js');

const enabled = process.env.DG_TEST_DB === '1';
const stamp = Date.now().toString(36).toUpperCase();
const prefix = `LED${stamp}`;

const adminHeaders = {
  'X-DG-User': 'tester',
  'X-DG-Role': 'admin',
  'content-type': 'application/json',
};
const viewerHeaders = {
  'X-DG-User': 'observer',
  'X-DG-Role': 'viewer',
  'content-type': 'application/json',
};

let server;
let base = '';
let changeId = 0;

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { ...adminHeaders, ...(options.headers || {}) },
  });
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('text/csv')) {
    return { status: response.status, buffer: Buffer.from(await response.arrayBuffer()) };
  }
  return { status: response.status, body: await response.json() };
}

async function waitForLog(requestId, predicate, tries = 20) {
  for (let index = 0; index < tries; index += 1) {
    const rows = await query(
      'SELECT * FROM dg_operation_log WHERE request_id = ? ORDER BY id DESC',
      [requestId],
    );
    const found = rows.find(predicate);
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

async function seedAssets() {
  const rows = [
    {
      type: 'device',
      externalId: `${prefix}-A`,
      itopClass: 'Server',
      code: `${prefix}-A`,
      name: 'SRV-A',
      serial: `${prefix}-SN-A`,
      ip: '10.10.0.1',
      dc: 'DC-A',
      cabinet: 'R01',
      quality: 'pass',
    },
    {
      type: 'device',
      externalId: `${prefix}-B`,
      itopClass: 'NetworkDevice',
      code: `${prefix}-B`,
      name: 'SW-B',
      serial: `${prefix}-SN-B`,
      ip: '10.10.0.2',
      dc: 'DC-A',
      cabinet: 'R01',
      quality: 'warn',
    },
    {
      type: 'cabinet',
      externalId: `${prefix}-C`,
      itopClass: 'Rack',
      code: `${prefix}-C`,
      name: 'RACK-C',
      serial: null,
      ip: null,
      dc: 'DC-A',
      cabinet: 'R02',
      quality: 'unchecked',
    },
  ];

  const now = '2026-11-18 10:00:00';
  for (const row of rows) {
    await query(
      `INSERT INTO dg_asset
         (entity_type, external_id, itop_class, asset_code, asset_name, serial_number,
          management_ip, datacenter_code, cabinet_code, quality_status, raw_json,
          last_sync_time, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [
        row.type,
        row.externalId,
        row.itopClass,
        row.code,
        row.name,
        row.serial,
        row.ip,
        row.dc,
        row.cabinet,
        row.quality,
        JSON.stringify({ name: row.name }),
        now,
        now,
        now,
        'tester',
        'tester',
      ],
    );
  }

  const first = await query(
    `INSERT INTO dg_change_record
       (biz_type, biz_id, change_type, before_json, after_json, operator, operate_time, remark)
     VALUES (?, ?, 'create', NULL, ?, 'tester', '2026-11-18 10:00:01', 'create')`,
    [`lt_${stamp}`, 101, JSON.stringify({ dictName: '初始' })],
  );
  const second = await query(
    `INSERT INTO dg_change_record
       (biz_type, biz_id, change_type, before_json, after_json, operator, operate_time, remark)
     VALUES (?, ?, 'update', ?, ?, 'tester', '2026-11-18 10:05:00', 'update')`,
    [
      `lt_${stamp}`,
      101,
      JSON.stringify({ dictName: '初始' }),
      JSON.stringify({ dictName: '修改后' }),
    ],
  );
  changeId = second.insertId;
  expect(first.insertId).toBeGreaterThan(0);
}

describe.skipIf(!enabled)('S3 台账与审计 API（集成）', () => {
  beforeAll(async () => {
    await runMigrations();
    const app = createApp({ skipMock: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1`;
    await seedAssets();
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(() => resolve()));
    await query('DELETE FROM dg_asset WHERE external_id LIKE ?', [`${prefix}%`]);
    await query('DELETE FROM dg_change_record WHERE biz_type = ?', [
      `lt_${stamp}`,
    ]);
    await query('DELETE FROM dg_operation_log WHERE request_id LIKE ?', [
      `${prefix}%`,
    ]);
    await closePool();
  });

  it('台账多条件分页与数据库 count 一致', async () => {
    const listed = await call(
      `/ledger?keyword=${prefix}&page=1&pageSize=2`,
    );
    expect(listed.status).toBe(200);
    expect(listed.body.success).toBe(true);
    expect(listed.body.data.total).toBe(3);
    expect(listed.body.data.list).toHaveLength(2);
    expect(listed.body.data.page).toBe(1);
    expect(listed.body.data.pageSize).toBe(2);

    const counted = await query(
      'SELECT COUNT(*) AS total FROM dg_asset WHERE deleted = 0 AND asset_code LIKE ?',
      [`%${prefix}%`],
    );
    expect(listed.body.data.total).toBe(Number(counted[0].total));

    const filtered = await call(
      `/ledger?keyword=${prefix}&entityType=device&qualityStatus=pass`,
    );
    expect(filtered.body.data.total).toBe(1);
    expect(filtered.body.data.list[0].assetCode).toBe(`${prefix}-A`);

    const sorted = await call(
      `/ledger?keyword=${prefix}&sortField=assetCode&sortOrder=asc&pageSize=10`,
    );
    expect(sorted.body.data.list.map((item) => item.assetCode)).toEqual([
      `${prefix}-A`,
      `${prefix}-B`,
      `${prefix}-C`,
    ]);
  });

  it('CSV 导出携带 BOM，行数为 total + 1', async () => {
    const requestId = `${prefix}-EXPORT`;
    const exported = await call(`/ledger/export?keyword=${prefix}`, {
      headers: { 'x-request-id': requestId },
    });
    expect(exported.status).toBe(200);
    // fetch.text() 会吞掉 BOM，必须校验原始字节
    expect(exported.buffer[0]).toBe(0xef);
    expect(exported.buffer[1]).toBe(0xbb);
    expect(exported.buffer[2]).toBe(0xbf);

    const text = exported.buffer.toString('utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain('实体类型');
    expect(text).toContain('资产编码');

    const lines = text.split('\r\n').filter(Boolean);
    expect(lines).toHaveLength(4);

    const log = await waitForLog(requestId, (row) => row.action === 'export');
    expect(log).toBeTruthy();
    expect(log.result).toBe('success');
    expect(log.resource).toBe('ledger');
  });

  it('viewer 导出被拒绝且记录 export/fail 操作日志', async () => {
    const requestId = `${prefix}-VIEWER`;
    const denied = await call(`/ledger/export?keyword=${prefix}`, {
      headers: { ...viewerHeaders, 'x-request-id': requestId },
    });
    expect(denied.status).toBe(403);
    expect(denied.body.errorCode).toBe('DG-4030');

    const log = await waitForLog(
      requestId,
      (row) => row.action === 'export' && row.result === 'fail',
    );
    expect(log).toBeTruthy();
    expect(log.error_code).toBe('DG-4030');
    expect(log.operator).toBe('observer');
  });

  it('变更审计分页与详情返回前后快照', async () => {
    const listed = await call(
      `/changes?bizType=lt_${stamp}&page=1&pageSize=10`,
    );
    expect(listed.body.data.total).toBe(2);
    const latest = listed.body.data.list[0];
    expect(latest.changeType).toBe('update');
    expect(latest.before).toEqual({ dictName: '初始' });
    expect(latest.after).toEqual({ dictName: '修改后' });

    const detail = await call(`/changes/${changeId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.id).toBe(changeId);
    expect(detail.body.data.after).toEqual({ dictName: '修改后' });
  });

  it('变更审计支持创建记录（before 为空）', async () => {
    const listed = await call(
      `/changes?bizType=lt_${stamp}&changeType=create`,
    );
    expect(listed.body.data.total).toBe(1);
    expect(listed.body.data.list[0].before).toBeNull();
    expect(listed.body.data.list[0].after).toEqual({ dictName: '初始' });
  });

  it('操作日志按动作与结果筛选', async () => {
    const listed = await call(
      `/operation-logs?action=export&result=fail&operator=observer`,
    );
    expect(listed.status).toBe(200);
    expect(listed.body.data.total).toBeGreaterThanOrEqual(1);
    expect(listed.body.data.list[0].errorCode).toBe('DG-4030');
  });

  it('变更详情不存在返回 DG-4003', async () => {
    const missing = await call('/changes/999999999');
    expect(missing.status).toBe(404);
    expect(missing.body.errorCode).toBe('DG-4003');
  });
});
