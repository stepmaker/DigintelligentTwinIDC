/**
 * §8.8 数据分类分级验收（P1-2）
 *
 * 门控：DG_TEST_DB=1（真实 MySQL，库名由 test:db 注入）。
 * 覆盖：
 *   1. 元数据实体/字段 data_level 必填与校验（默认 L2，非法值 400）；
 *   2. L3/L4 字段在台账查询与 CSV 导出中脱敏；
 *   3. L4 数据禁止导出（DG-4031）；
 *   4. L3 导出需审批单号（DG-4032），带审批单号可导出且审批号回传。
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runMigrations } = require('../governance/migrate.js');
const { query, closePool } = require('../governance/db.js');

const enabled = process.env.DG_TEST_DB === '1';
const stamp = Date.now().toString(36);
const PREFIX = `CLS${stamp}`.toUpperCase();
const ENTITY_CODE = `cls${stamp}_device`;
const SOURCE_CODE = `cls${stamp}_src`;

const headers = {
  'X-DG-User': 'cls-tester',
  'X-DG-Role': 'admin',
  'content-type': 'application/json',
};

let server;
let base = '';
let sourceId = null;

async function call(path, options = {}) {
  const payload =
    options.body !== undefined && typeof options.body !== 'string'
      ? JSON.stringify(options.body)
      : options.body;
  const response = await fetch(`${base}${path}`, {
    ...options,
    body: payload,
    headers: { ...headers, ...(options.headers || {}) },
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  return { status: response.status, body, text, headers: response.headers };
}

async function cleanup() {
  const metadataIds = `SELECT id FROM dg_metadata WHERE entity_code LIKE 'cls${stamp}%'`;
  await query(`DELETE FROM dg_metadata_col WHERE metadata_id IN (${metadataIds})`).catch(() => {});
  await query("DELETE FROM dg_metadata WHERE entity_code LIKE ?", [`cls${stamp}%`]).catch(
    () => {},
  );
  await query('DELETE FROM dg_metadata_source WHERE source_code LIKE ?', [
    `cls${stamp}%`,
  ]).catch(() => {});
  await query('DELETE FROM dg_asset WHERE external_id LIKE ?', [`${PREFIX}%`]).catch(() => {});
  await query('DELETE FROM dg_data_class WHERE class_code LIKE ?', [`${PREFIX}%`]).catch(
    () => {},
  );
}

describe.skipIf(!enabled)('数据分类分级（§8.8）', () => {
  beforeAll(async () => {
    await runMigrations({ info() {}, warn() {}, error() {} });
    await cleanup();
    server = createApp({ skipMock: true }).listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1`;
  }, 120000);

  afterAll(async () => {
    await cleanup().catch(() => {});
    if (server) await new Promise((resolve) => server.close(resolve));
    await closePool().catch(() => {});
  });

  it('元数据实体与字段分级可写可查，缺省为 L2', async () => {
    const source = await call('/sources', {
      method: 'POST',
      body: {
        sourceCode: SOURCE_CODE,
        sourceName: '分类分级测试源',
        sourceType: 'local',
      },
    });
    expect(source.status).toBe(200);
    sourceId = source.body.data.id;

    const created = await call('/metadata', {
      method: 'POST',
      body: {
        sourceId,
        entityCode: ENTITY_CODE,
        entityName: '分级测试设备',
        owner: 'alice',
        dataLevel: 'L3',
        columns: [
          { colCode: 'management_ip', colName: '管理IP', dataType: 'string', dataLevel: 'L4' },
          { colCode: 'asset_name', colName: '资产名称', dataType: 'string' },
        ],
      },
    });
    expect(created.status).toBe(200);
    expect(created.body.data.dataLevel).toBe('L3');

    const detail = await call(`/metadata/${created.body.data.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.dataLevel).toBe('L3');
    const columns = detail.body.data.columns;
    expect(columns.find((item) => item.colCode === 'management_ip').dataLevel).toBe('L4');
    expect(columns.find((item) => item.colCode === 'asset_name').dataLevel).toBe('L2');

    const filtered = await call(`/metadata?dataLevel=L3&keyword=${ENTITY_CODE}`);
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.list.some((item) => item.entityCode === ENTITY_CODE)).toBe(true);
  });

  it('抽样 100 字段分级完整率 100%', async () => {
    const levels = ['L1', 'L2', 'L3', 'L4'];
    const columns = Array.from({ length: 100 }, (_, index) => {
      const column = {
        colCode: `sample_col_${index}`,
        colName: `抽样字段 ${index}`,
        dataType: 'string',
      };
      // 每 4 个字段缺省一个，用于验证默认分级仍能补齐为 L2
      if (index % 4 !== 0) column.dataLevel = levels[index % 4];
      return column;
    });

    const created = await call('/metadata', {
      method: 'POST',
      body: {
        sourceId,
        entityCode: `${ENTITY_CODE}_s100`,
        entityName: '百字段抽样',
        dataLevel: 'L2',
        columns,
      },
    });
    expect(created.status).toBe(200);

    const [row] = await query(
      `SELECT COUNT(*) AS total,
              SUM(data_level IN ('L1','L2','L3','L4')) AS valid,
              SUM(data_level IS NULL OR data_level = '') AS missing
         FROM dg_metadata_col
        WHERE metadata_id = ? AND deleted = 0`,
      [created.body.data.id],
    );
    expect(Number(row.total)).toBe(100);
    expect(Number(row.valid)).toBe(100);
    expect(Number(row.missing)).toBe(0);

    const entities = await query(
      `SELECT COUNT(*) AS total,
              SUM(data_level IN ('L1','L2','L3','L4')) AS valid
         FROM dg_metadata
        WHERE entity_code LIKE ? AND deleted = 0`,
      [`cls${stamp}%`],
    );
    expect(Number(entities[0].total)).toBeGreaterThanOrEqual(2);
    expect(Number(entities[0].valid)).toBe(Number(entities[0].total));
  });

  it('非法分级返回 400', async () => {
    const invalid = await call('/metadata', {
      method: 'POST',
      body: {
        sourceId,
        entityCode: `${ENTITY_CODE}_bad`,
        entityName: '非法分级',
        dataLevel: 'L9',
      },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.errorCode).toBe('DG-4001');
  });

  it('L3/L4 字段在台账查询中脱敏', async () => {
    await query(
      `INSERT INTO dg_asset
         (entity_type, external_id, itop_class, asset_code, asset_name, serial_number,
          management_ip, datacenter_code, cabinet_code, status, owner, quality_status,
          create_time, update_time, deleted)
       VALUES ('device', ?, 'Server', ?, '分类设备', 'SN-SECRET-001', '10.99.99.99',
               'DC-CLS', 'R-CLS', 'in_service', 'alice', 'pass', NOW(), NOW(), 0)`,
      [`${PREFIX}-A1`, `${PREFIX}-A1`],
    );
    await query(
      `INSERT INTO dg_data_class
         (class_code, target_type, entity_code, field_code, data_level, category,
          sensitive_flag, mask_policy, monitor_enabled, create_time, update_time, deleted)
       VALUES (?, 'field', 'device', 'management_ip', 'L3', 'personal', 1, 'mask', 1, NOW(), NOW(), 0),
              (?, 'field', 'device', 'serial_number', 'L3', 'important', 1, 'mask', 1, NOW(), NOW(), 0)`,
      [`${PREFIX}-F1`, `${PREFIX}-F2`],
    );

    const list = await call(`/ledger?keyword=${PREFIX}-A1`);
    expect(list.status).toBe(200);
    const row = list.body.data.list[0];
    expect(row.managementIp).not.toBe('10.99.99.99');
    expect(row.managementIp).toContain('*');
    expect(row.serialNumber).not.toBe('SN-SECRET-001');
  });

  it('L4 数据禁止导出', async () => {
    await query(
      `INSERT INTO dg_data_class
         (class_code, target_type, entity_code, field_code, data_level, category,
          sensitive_flag, mask_policy, monitor_enabled, create_time, update_time, deleted)
       VALUES (?, 'field', 'device', 'serial_number', 'L4', 'core', 1, 'mask', 1, NOW(), NOW(), 0)`,
      [`${PREFIX}-F3`],
    );

    const blocked = await call(`/ledger/export?keyword=${PREFIX}-A1`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.errorCode).toBe('DG-4031');
  });

  it('L3 导出需审批单号，带审批号返回脱敏 CSV', async () => {
    await query('DELETE FROM dg_data_class WHERE class_code = ?', [`${PREFIX}-F3`]);

    const noApproval = await call(`/ledger/export?keyword=${PREFIX}-A1`);
    expect(noApproval.status).toBe(403);
    expect(noApproval.body.errorCode).toBe('DG-4032');

    const approved = await call(
      `/ledger/export?keyword=${PREFIX}-A1&approvalId=APR-${stamp}`,
    );
    expect(approved.status).toBe(200);
    expect(approved.headers.get('x-dg-export-approval')).toBe(`APR-${stamp}`);
    expect(approved.text).toContain('管理IP');
    expect(approved.text).not.toContain('10.99.99.99');
    expect(approved.text).not.toContain('SN-SECRET-001');
  });
});
