/**
 * S6 数据地图与权限 API 集成测试（真实 MySQL）
 *
 * 启用方式：
 *   $env:DG_TEST_DB='1'
 *   $env:DG_DB_HOST='127.0.0.1'; $env:DG_DB_PORT='13306'
 *   $env:DG_DB_USER='root'; $env:DG_DB_PASSWORD='root_pass'; $env:DG_DB_NAME='itop_dg'
 *   npx vitest run server/__tests__/s6.api.test.js --no-file-parallelism
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runMigrations } = require('../governance/migrate.js');
const { query, closePool } = require('../governance/db.js');

const enabled = process.env.DG_TEST_DB === '1';
const stamp = Date.now().toString(36).toUpperCase();
const DC_A = `DC-S6A-${stamp}`;
const DC_B = `DC-S6B-${stamp}`;
const viewerUser = `viewer_s6_${stamp.toLowerCase()}`;
const bareUser = `bare_s6_${stamp.toLowerCase()}`;
const tagCode = `s6_tag_${stamp.toLowerCase()}`;
const tempRole = `s6role_${stamp.toLowerCase()}`;

const adminHeaders = {
  'X-DG-User': 'tester',
  'X-DG-Role': 'admin',
  'content-type': 'application/json',
};

let server;
let base = '';
let assetAId = 0;
let assetBId = 0;
let tempRoleId = 0;
let metadataId = 0;

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { ...adminHeaders, ...(options.headers || {}) },
  });
  return { status: response.status, body: await response.json() };
}

function viewer(path, options = {}) {
  return call(path, {
    ...options,
    headers: {
      'X-DG-User': viewerUser,
      'X-DG-Role': 'viewer',
      'content-type': 'application/json',
      ...(options.headers || {}),
    },
  });
}

describe.skipIf(!enabled)('S6 数据地图与权限（集成）', () => {
  beforeAll(async () => {
    await runMigrations();
    const app = createApp({ skipMock: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1`;

    // 两个机房各一台设备，iTop 类不同以验证标签过滤
    const insA = await query(
      `INSERT INTO dg_asset
         (entity_type, external_id, itop_class, asset_code, asset_name, management_ip,
          datacenter_code, cabinet_code, status, quality_status,
          create_time, update_time, create_by, update_by, deleted)
       VALUES ('device', ?, 'Server', ?, '服务器 A', '10.9.1.1', ?, 'R-A01', 'in_use', 'pass',
               NOW(), NOW(), 'seed', 'seed', 0)`,
      [`s6-a-${stamp}`, `SRV-A-${stamp}`, DC_A],
    );
    assetAId = insA.insertId;

    const insB = await query(
      `INSERT INTO dg_asset
         (entity_type, external_id, itop_class, asset_code, asset_name, management_ip,
          datacenter_code, cabinet_code, status, quality_status,
          create_time, update_time, create_by, update_by, deleted)
       VALUES ('device', ?, 'NetworkDevice', ?, '交换机 B', '10.9.2.1', ?, 'R-B01', 'in_use', 'fail',
               NOW(), NOW(), 'seed', 'seed', 0)`,
      [`s6-b-${stamp}`, `SW-B-${stamp}`, DC_B],
    );
    assetBId = insB.insertId;

    // 元数据 + 标签（标签挂在 Server 类元数据上）
    const meta = await query(
      `INSERT INTO dg_metadata
         (source_id, entity_code, entity_name, itop_class, owner, quality_score, last_sync_time,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (0, 'device', '设备元数据', 'Server', 'owner-a', 95.50, NOW(),
               NOW(), NOW(), 'seed', 'seed', 0)`,
    );
    metadataId = meta.insertId;
    const tag = await query(
      `INSERT INTO dg_tag
         (tag_code, tag_name, tag_group, color, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, '核心系统', 'biz', 'red', NOW(), NOW(), 'seed', 'seed', 0)`,
      [tagCode],
    );
    await query(
      'INSERT INTO dg_tag_rel (tag_id, metadata_id, create_time) VALUES (?, ?, NOW())',
      [tag.insertId, meta.insertId],
    );

    // 数据范围：viewer 只授权 DC_A
    await query(
      'INSERT INTO dg_user_scope (username, scope_type, scope_value, create_time) VALUES (?, ?, ?, NOW())',
      [viewerUser, 'datacenter', DC_A],
    );

    // 临时角色用于授权测试
    const role = await query(
      'INSERT INTO dg_sys_role (role_code, role_name, create_time, update_time, deleted) VALUES (?, ?, NOW(), NOW(), 0)',
      [tempRole, 'S6 临时角色'],
    );
    tempRoleId = role.insertId;
  });

  afterAll(async () => {
    await query('DELETE FROM dg_user_scope WHERE username IN (?, ?)', [viewerUser, bareUser]);
    await query('DELETE FROM dg_asset WHERE external_id LIKE ?', [`%${stamp}%`]);
    await query(
      `DELETE tr FROM dg_tag_rel tr JOIN dg_tag t ON t.id = tr.tag_id WHERE t.tag_code = ?`,
      [tagCode],
    );
    await query('DELETE FROM dg_tag WHERE tag_code = ?', [tagCode]);
    if (metadataId) await query('DELETE FROM dg_metadata WHERE id = ?', [metadataId]);
    await query('DELETE FROM dg_sys_role_perm WHERE role_id = ?', [tempRoleId]);
    await query('DELETE FROM dg_sys_role WHERE id = ?', [tempRoleId]);
    await query('DELETE FROM dg_change_record WHERE operate_time > DATE_SUB(NOW(), INTERVAL 1 HOUR)');
    await query('DELETE FROM dg_operation_log WHERE create_time > DATE_SUB(NOW(), INTERVAL 1 HOUR)');
    if (server) await new Promise((resolve) => server.close(() => resolve()));
    await closePool();
  });

  it('GET /me/permissions 返回当前身份权限点', async () => {
    const res = await call('/me/permissions');
    expect(res.status).toBe(200);
    expect(res.body.data.operator).toBe('tester');
    expect(res.body.data.role).toBe('admin');
    expect(res.body.data.permissions).toEqual(
      expect.arrayContaining(['governance:read', 'governance:write', 'governance:execute', 'governance:export']),
    );
  });

  it('GET /roles 返回角色与授权点', async () => {
    const res = await call('/roles');
    expect(res.status).toBe(200);
    const admin = res.body.data.find((role) => role.roleCode === 'admin');
    expect(admin).toBeDefined();
    expect(admin.permissions).toEqual(
      expect.arrayContaining(['governance:read', 'governance:write']),
    );
  });

  it('PUT /roles/{id}/permissions 校验非法权限点', async () => {
    const res = await call(`/roles/${tempRoleId}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ permCodes: ['governance:read', 'not:exist'] }),
    });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe('DG-4001');
  });

  it('PUT /roles/{id}/permissions 授权成功并写变更审计', async () => {
    const res = await call(`/roles/${tempRoleId}/permissions`, {
      method: 'PUT',
      body: JSON.stringify({ permCodes: ['governance:read', 'governance:execute'] }),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.permissions.sort()).toEqual(
      ['governance:execute', 'governance:read'].sort(),
    );

    const changes = await query(
      `SELECT * FROM dg_change_record WHERE biz_type = 'role' AND biz_id = ? ORDER BY id DESC LIMIT 1`,
      [tempRoleId],
    );
    expect(changes.length).toBe(1);
    const after = typeof changes[0].after_json === 'string'
      ? JSON.parse(changes[0].after_json)
      : changes[0].after_json;
    expect(after.permissions).toEqual(
      expect.arrayContaining(['governance:read', 'governance:execute']),
    );
  });

  it('viewer 写接口返回 DG-4030', async () => {
    const res = await viewer('/clean-jobs', {
      method: 'POST',
      body: JSON.stringify({
        jobCode: `s6_deny_${stamp.toLowerCase()}`,
        jobName: '越权创建',
        entityCode: 'device',
      }),
    });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe('DG-4030');
  });

  it('viewer 台账只返回授权机房数据', async () => {
    const res = await viewer('/ledger?page=1&pageSize=50');
    expect(res.status).toBe(200);
    const list = res.body.data.list;
    const ids = list.map((row) => row.id);
    expect(ids).toContain(assetAId);
    expect(ids).not.toContain(assetBId);
    expect(list.every((row) => row.datacenterCode === DC_A)).toBe(true);
  });

  it('无范围配置的 viewer 越权查询返回空集而非报错', async () => {
    const res = await call('/ledger?page=1&pageSize=50', {
      headers: { 'X-DG-User': bareUser, 'X-DG-Role': 'viewer' },
    });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.list).toEqual([]);
    expect(res.body.data.total).toBe(0);
  });

  it('GET /map/search 受数据范围限制', async () => {
    const res = await viewer('/map/search?page=1&pageSize=50');
    expect(res.status).toBe(200);
    expect(res.body.data.scoped).toBe(true);
    const ids = res.body.data.list.map((row) => row.id);
    expect(ids).toContain(assetAId);
    expect(ids).not.toContain(assetBId);
  });

  it('GET /map/search 按标签过滤与台账一致', async () => {
    const tags = await query('SELECT id FROM dg_tag WHERE tag_code = ?', [tagCode]);
    const tagId = tags[0].id;

    const mapRes = await call(`/map/search?tagId=${tagId}&page=1&pageSize=50`);
    const ledgerRes = await call(`/ledger?tagId=${tagId}&page=1&pageSize=50`);
    expect(mapRes.status).toBe(200);
    expect(ledgerRes.status).toBe(200);

    const mapIds = mapRes.body.data.list.map((row) => row.id).sort();
    const ledgerIds = ledgerRes.body.data.list.map((row) => row.id).sort();
    expect(mapIds).toEqual(ledgerIds);
    expect(mapIds).toContain(assetAId);
    expect(mapIds).not.toContain(assetBId);
    // 标签随结果返回
    const hit = mapRes.body.data.list.find((row) => row.id === assetAId);
    expect(hit.tags.map((tag) => tag.tagCode)).toContain(tagCode);
  });

  it('GET /map/{id} 越权访问返回 404', async () => {
    const res = await viewer(`/map/${assetBId}`);
    expect(res.status).toBe(404);
    expect(res.body.errorCode).toBe('DG-4040');
  });

  it('GET /map/{id} 返回资产 + 标签 + 质量 + 血缘入口', async () => {
    const res = await call(`/map/${assetAId}`);
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data.asset.id).toBe(assetAId);
    expect(data.tags.map((tag) => tag.tagCode)).toContain(tagCode);
    expect(Array.isArray(data.metadata)).toBe(true);
    expect(data.quality === null || typeof data.quality.score === 'number').toBe(true);
    expect(data.lineage).toEqual({
      nodeType: 'asset',
      nodeId: String(assetAId),
      upstreamCount: expect.any(Number),
      downstreamCount: expect.any(Number),
    });
  });

  it('user-scopes 新增 / 重复 / 删除', async () => {
    const created = await call('/user-scopes', {
      method: 'POST',
      body: JSON.stringify({ username: bareUser, scopeType: 'datacenter', scopeValue: DC_B }),
    });
    expect(created.status).toBe(200);
    expect(created.body.data.scopeValue).toBe(DC_B);

    const duplicated = await call('/user-scopes', {
      method: 'POST',
      body: JSON.stringify({ username: bareUser, scopeType: 'datacenter', scopeValue: DC_B }),
    });
    expect(duplicated.status).toBe(409);
    expect(duplicated.body.errorCode).toBe('DG-4002');

    // 授权后 bare 用户可见 DC_B
    const ledger = await call('/ledger?page=1&pageSize=50', {
      headers: { 'X-DG-User': bareUser, 'X-DG-Role': 'viewer' },
    });
    expect(ledger.body.data.list.map((row) => row.id)).toContain(assetBId);

    const removed = await call(`/user-scopes/${created.body.data.id}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);

    const afterDelete = await call('/ledger?page=1&pageSize=50', {
      headers: { 'X-DG-User': bareUser, 'X-DG-Role': 'viewer' },
    });
    expect(afterDelete.body.data.list).toEqual([]);
  });

  it('未知角色返回 DG-4030', async () => {
    const res = await call('/ledger', {
      headers: { 'X-DG-User': 'someone', 'X-DG-Role': 'ghost' },
    });
    expect(res.status).toBe(403);
    expect(res.body.errorCode).toBe('DG-4030');
  });
});
