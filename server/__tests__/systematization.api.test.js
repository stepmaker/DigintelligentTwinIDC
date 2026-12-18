/**
 * §4.2.1 治理体系化 API 集成测试（真实 MySQL）
 *
 * 启用方式：
 *   $env:DG_TEST_DB='1'
 *   $env:DG_DB_HOST='127.0.0.1'; $env:DG_DB_PORT='13306'
 *   $env:DG_DB_USER='itop'; $env:DG_DB_PASSWORD='itop_pass'; $env:DG_DB_NAME='itop_dg_test'
 *   npx vitest run server/__tests__/systematization.api.test.js --no-file-parallelism
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runMigrations } = require('../governance/migrate.js');
const { query, closePool } = require('../governance/db.js');

const enabled = process.env.DG_TEST_DB === '1';
const stamp = Date.now().toString(36).toUpperCase();
const assetCode = `DA_${stamp}`;
const serviceCode = `SVC_${stamp}`;
const classCode = `CLS_${stamp}`;
const archiveNo = `ARC_${stamp}`;
const ownerEntity = `srv_${stamp.toLowerCase()}`;

const adminHeaders = {
  'X-DG-User': 'tester',
  'X-DG-Role': 'admin',
  'content-type': 'application/json',
};

let server;
let base = '';
const state = { assetId: 0, serviceId: 0, slaId: 0, classId: 0, archiveId: 0, ownerId: 0 };

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { ...adminHeaders, ...(options.headers || {}) },
  });
  return { status: response.status, body: await response.json() };
}

function json(method, data) {
  return { method, body: JSON.stringify(data) };
}

describe.skipIf(!enabled)('§4.2.1 治理体系化（集成）', () => {
  beforeAll(async () => {
    await runMigrations();
    const app = createApp({ skipMock: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1`;
  });

  afterAll(async () => {
    await query('DELETE FROM dg_service_metric WHERE service_id = ?', [state.serviceId]);
    await query('DELETE FROM dg_service_sla WHERE service_id = ?', [state.serviceId]);
    await query('DELETE FROM dg_service_catalog WHERE service_code = ?', [serviceCode]);
    await query('DELETE FROM dg_data_asset WHERE asset_code = ?', [assetCode]);
    await query('DELETE FROM dg_data_class WHERE class_code = ?', [classCode]);
    await query('DELETE FROM dg_lifecycle_archive WHERE archive_no = ?', [archiveNo]);
    await query('DELETE FROM dg_quality_remediation WHERE owner_id = ?', [state.ownerId]);
    await query('DELETE FROM dg_quality_owner WHERE id = ?', [state.ownerId]);
    if (server) await new Promise((resolve) => server.close(resolve));
    await closePool();
  });

  it('迁移后 8 张体系化表存在', async () => {
    const rows = await query(
      `SELECT TABLE_NAME FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME IN ('dg_data_asset','dg_service_catalog','dg_service_sla',
            'dg_service_metric','dg_data_class','dg_lifecycle_archive',
            'dg_quality_owner','dg_quality_remediation')`,
    );
    expect(rows).toHaveLength(8);
  });

  it('数据资产目录：创建、查询、更新、删除', async () => {
    const created = await call(
      '/data-assets',
      json('POST', {
        assetCode,
        assetName: '机房资产主数据',
        entityCode: 'datacenter',
        owner: '张三',
        ownerDept: '运维部',
        sourceSystem: 'itop',
        dataLevel: 'L3',
        valueMethod: 'cost',
        valueAmount: 120000,
        volumeRows: 36,
      }),
    );
    expect(created.status).toBe(200);
    expect(created.body.data.assetCode).toBe(assetCode);
    state.assetId = created.body.data.id;

    const list = await call(`/data-assets?keyword=${assetCode}`);
    expect(list.body.data.total).toBeGreaterThanOrEqual(1);

    const updated = await call(`/data-assets/${state.assetId}`, json('PUT', { shareType: 'restricted' }));
    expect(updated.body.data.shareType).toBe('restricted');

    const duplicate = await call(
      '/data-assets',
      json('POST', { assetCode, assetName: '重复编码', owner: '李四' }),
    );
    expect(duplicate.status).toBe(400);
    expect(duplicate.body.errorMessage).toContain('已存在');
  });

  it('数据服务目录：服务 + SLA 唯一约束 + 调用度量 upsert', async () => {
    const created = await call(
      '/service-catalog',
      json('POST', {
        serviceCode,
        serviceName: '资产查询服务',
        serviceType: 'api',
        assetId: state.assetId,
        assetCode,
        provider: '数据平台组',
        consumerScope: '运维门户',
      }),
    );
    expect(created.status).toBe(200);
    state.serviceId = created.body.data.id;

    const sla = await call(
      '/service-slas',
      json('POST', {
        serviceId: state.serviceId,
        availabilityTarget: 99.95,
        responseMs: 300,
        throttleQps: 200,
        throttleBurst: 400,
        degradeStrategy: '返回缓存快照',
        drLevel: '同城双活',
      }),
    );
    expect(sla.status).toBe(200);
    state.slaId = sla.body.data.id;

    const duplicated = await call('/service-slas', json('POST', { serviceId: state.serviceId }));
    expect(duplicated.status).toBe(400);

    const metric = await call(
      '/service-metrics',
      json('POST', {
        serviceId: state.serviceId,
        statDate: '2026-11-27',
        callCount: 1000,
        successCount: 990,
        failCount: 10,
        avgLatencyMs: 120,
        p95LatencyMs: 260,
        throttledCount: 5,
      }),
    );
    expect(metric.status).toBe(200);
    expect(metric.body.data.callCount).toBe(1000);

    const metricAgain = await call(
      '/service-metrics',
      json('POST', { serviceId: state.serviceId, statDate: '2026-11-27', callCount: 1200 }),
    );
    expect(metricAgain.body.data.callCount).toBe(1200);
    expect(metricAgain.body.data.id).toBe(metric.body.data.id);
  });

  it('分类分级：L1–L4 与脱敏策略可写入查询', async () => {
    const created = await call(
      '/data-classes',
      json('POST', {
        classCode,
        targetType: 'field',
        entityCode: 'device',
        fieldCode: 'management_ip',
        dataLevel: 'L3',
        category: 'important',
        sensitiveFlag: 1,
        maskPolicy: 'mask',
        riskLevel: 'medium',
      }),
    );
    expect(created.status).toBe(200);
    state.classId = created.body.data.id;
    expect(created.body.data.sensitiveFlag).toBe(1);

    const list = await call(`/data-classes?dataLevel=L3&keyword=${classCode}`);
    expect(list.body.data.list[0].maskPolicy).toBe('mask');
  });

  it('生命周期归档：退役快照与审计索引持久化', async () => {
    const created = await call(
      '/lifecycle-archives',
      json('POST', {
        archiveNo,
        entityType: 'device',
        assetId: state.assetId,
        assetCode,
        assetName: '退役服务器',
        stage: 'retire',
        action: 'retire',
        auditIndex: `AUD-${stamp}`,
        snapshot: { assetCode, managementIp: '10.0.0.9', status: 'retired' },
        archiveReason: '设备报废',
      }),
    );
    expect(created.status).toBe(200);
    state.archiveId = created.body.data.id;
    expect(created.body.data.operator).toBe('tester');

    const detail = await call(`/lifecycle-archives/${state.archiveId}`);
    expect(detail.body.data.auditIndex).toBe(`AUD-${stamp}`);
    expect(typeof detail.body.data.snapshot === 'string' || typeof detail.body.data.snapshot === 'object').toBe(
      true,
    );
  });

  it('质量责任人 + 月度整改：remaining 自动结算', async () => {
    const owner = await call(
      '/quality-owners',
      json('POST', {
        entityCode: ownerEntity,
        dimension: 'timeliness',
        owner: '王五',
        backupOwner: '赵六',
        targetScore: 96,
      }),
    );
    expect(owner.status).toBe(200);
    state.ownerId = owner.body.data.id;

    const duplicated = await call(
      '/quality-owners',
      json('POST', { entityCode: ownerEntity, dimension: 'timeliness', owner: '钱七' }),
    );
    expect(duplicated.status).toBe(400);

    const remediation = await call(
      '/quality-remediations',
      json('POST', {
        ownerId: state.ownerId,
        entityCode: ownerEntity,
        dimension: 'timeliness',
        period: '2026-11',
        issueCount: 12,
        fixedCount: 9,
        scoreBefore: 88,
        scoreAfter: 94.5,
        status: 1,
      }),
    );
    expect(remediation.status).toBe(200);
    expect(remediation.body.data.remainingCount).toBe(3);
  });

  it('治理首页概览汇总新增体系化数据', async () => {
    const overview = await call('/systematization/overview');
    expect(overview.status).toBe(200);
    const data = overview.body.data;
    expect(data.dataAsset.total).toBeGreaterThanOrEqual(1);
    expect(data.service.withSla).toBeGreaterThanOrEqual(1);
    expect(data.dataClass.sensitive).toBeGreaterThanOrEqual(1);
    expect(data.lifecycle.retired).toBeGreaterThanOrEqual(1);
    expect(data.qualityOwner.byDimension.timeliness).toBeGreaterThanOrEqual(1);
    expect(data.remediation.open).toBeGreaterThanOrEqual(1);
  });

  it('删除资产目录为软删除，审计可查', async () => {
    const removed = await call(`/data-assets/${state.assetId}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
    const rows = await query('SELECT deleted FROM dg_data_asset WHERE id = ?', [state.assetId]);
    expect(rows[0].deleted).toBe(1);
    const changes = await query(
      "SELECT change_type FROM dg_change_record WHERE biz_type = 'data_asset' AND biz_id = ? ORDER BY id DESC",
      [state.assetId],
    );
    expect(changes.some((row) => row.change_type === 'delete')).toBe(true);
  });
});
