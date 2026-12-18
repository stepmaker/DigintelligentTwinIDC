/**
 * S5 清洗 / 质量 / 血缘 API 集成测试（真实 MySQL）
 *
 * 启用方式：
 *   $env:DG_TEST_DB='1'
 *   $env:DG_DB_HOST='127.0.0.1'; $env:DG_DB_PORT='13306'
 *   $env:DG_DB_USER='root'; $env:DG_DB_PASSWORD='root_pass'; $env:DG_DB_NAME='itop_dg'
 *   npx vitest run server/__tests__/s5.api.test.js --no-file-parallelism
 */
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createApp } = require('../create-app.js');
const { runMigrations } = require('../governance/migrate.js');
const { query, closePool } = require('../governance/db.js');

const enabled = process.env.DG_TEST_DB === '1';
const stamp = Date.now().toString(36).toUpperCase();
const entityCode = 'server';
const cleanJobCode = `ck_${stamp.toLowerCase()}`;
const dcCleanJobCode = `dcx_${stamp.toLowerCase()}`;
const qJobCode = `qq_${stamp.toLowerCase()}`;
const importCode = `IMP_${stamp}`;
const importBatch = `IMPB_${stamp}`;
const ledgerExternalId = `LED_${stamp}`;
const ledgerBatch = `LEDB_${stamp}`;

const adminHeaders = {
  'X-DG-User': 'tester',
  'X-DG-Role': 'admin',
  'content-type': 'application/json',
};

let server;
let base = '';
let cleanResultId = 0;

async function call(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { ...adminHeaders, ...(options.headers || {}) },
  });
  return { status: response.status, body: await response.json() };
}

describe.skipIf(!enabled)('S5 数据清洗 / 质量 / 血缘（集成）', () => {
  beforeAll(async () => {
    await runMigrations();
    const app = createApp({ skipMock: true });
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    base = `http://127.0.0.1:${server.address().port}/api/governance/v1`;

    // 准备：插入几条资产 + 业务规则（给 quality job 引用）
    await query(
      `INSERT INTO dg_asset
         (entity_type, external_id, itop_class, asset_code, asset_name,
          serial_number, management_ip, datacenter_code, cabinet_code, status,
          quality_status, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', NOW(), NOW(), 'seed', 'seed', 0)`,
      ['device', `ext-1-${stamp}`, 'Server', ' SRV-001 ', '服务器 A', 'SN-A', '10.0.0.1', 'DC01', 'R01', 'active'],
    );
    await query(
      `INSERT INTO dg_asset
         (entity_type, external_id, itop_class, asset_code, asset_name,
          serial_number, management_ip, datacenter_code, cabinet_code, status,
          quality_status, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', NOW(), NOW(), 'seed', 'seed', 0)`,
      ['device', `ext-2-${stamp}`, 'Server', '', '服务器 B', null, 'bad-ip', 'DC01', 'R02', 'active'],
    );
    await query(
      `INSERT INTO dg_asset
         (entity_type, external_id, itop_class, asset_code, asset_name,
          serial_number, management_ip, datacenter_code, cabinet_code, status,
          quality_status, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', NOW(), NOW(), 'seed', 'seed', 0)`,
      ['device', `ext-3-${stamp}`, 'Server', 'SRV-003', '服务器 C', 'SN-C', '10.0.0.3', 'DC01', 'R03', 'active'],
    );

    // 规则 1：asset_code 必填
    await query(
      `INSERT INTO dg_business_rule
         (rule_code, rule_name, rule_type, target_entity, rule_config, weight, status,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, 1, NOW(), NOW(), 'seed', 'seed', 0)`,
      ['rule_req_code_' + stamp, '资产编码必填', 'required', entityCode, JSON.stringify({ field: 'asset_code' }), 1.00],
    );
    // 规则 2：management_ip 正则校验
    await query(
      `INSERT INTO dg_business_rule
         (rule_code, rule_name, rule_type, target_entity, rule_config, weight, status,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, 1, NOW(), NOW(), 'seed', 'seed', 0)`,
      [
        'rule_ip_' + stamp,
        'IP 格式合法',
        'regex',
        entityCode,
        JSON.stringify({ field: 'management_ip', pattern: '^(\\d{1,3}\\.){3}\\d{1,3}$' }),
        2.00,
      ],
    );
    // 规则 3：serial_number 唯一
    await query(
      `INSERT INTO dg_business_rule
         (rule_code, rule_name, rule_type, target_entity, rule_config, weight, status,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, ?, ?, ?, 1, NOW(), NOW(), 'seed', 'seed', 0)`,
      ['rule_sn_' + stamp, 'SN 唯一', 'unique', entityCode, JSON.stringify({ field: 'serial_number' }), 1.50],
    );
  });

  afterAll(async () => {
    // 清理
    await query(
      `DELETE r FROM dg_clean_result r
        JOIN dg_clean_job j ON j.id = r.job_id WHERE j.job_code = ?`,
      [cleanJobCode],
    );
    await query(
      `DELETE r FROM dg_quality_result r
        JOIN dg_quality_job j ON j.id = r.job_id WHERE j.job_code = ?`,
      [qJobCode],
    );
    await query(
      'DELETE FROM dg_clean_rule WHERE job_id IN (SELECT id FROM dg_clean_job WHERE job_code = ?)',
      [dcCleanJobCode],
    );
    await query('DELETE FROM dg_clean_job WHERE job_code = ?', [cleanJobCode]);
    await query('DELETE FROM dg_clean_job WHERE job_code = ?', [dcCleanJobCode]);
    await query('DELETE FROM dg_quality_job WHERE job_code = ?', [qJobCode]);
    await query('DELETE FROM dg_asset WHERE entity_type = ? AND external_id LIKE ?', ['device', `%${stamp}%`]);
    await query(
      'DELETE FROM dg_business_rule WHERE rule_code IN (?, ?, ?)',
      [
        'rule_req_code_' + stamp,
        'rule_ip_' + stamp,
        'rule_sn_' + stamp,
      ],
    );
    await query('DELETE FROM dg_lineage WHERE batch_id IN (?, ?)', [importBatch, ledgerBatch]);
    await query('DELETE FROM dg_import_task WHERE import_code = ?', [importCode]);
    await query('DELETE FROM dg_asset_ledger WHERE external_id = ?', [ledgerExternalId]);
    await query('DELETE FROM dg_lineage WHERE create_time > DATE_SUB(NOW(), INTERVAL 1 HOUR)');
    await query('DELETE FROM dg_change_record WHERE operate_time > DATE_SUB(NOW(), INTERVAL 1 HOUR)');
    await query('DELETE FROM dg_operation_log WHERE create_time > DATE_SUB(NOW(), INTERVAL 1 HOUR)');
    if (server) await new Promise((resolve) => server.close(() => resolve()));
    await closePool();
  });

  // ===== Clean Jobs =====

  it('GET /clean-jobs/constants/rules 返回规则类型', async () => {
    const res = await call('/clean-jobs/constants/rules');
    expect(res.status).toBe(200);
    expect(res.body.data.ruleTypes).toEqual(
      expect.arrayContaining([
        'trim',
        'upper',
        'lower',
        'ip_normalize',
        'default_value',
        'regex_replace',
        'enum_map',
        'truncate',
        'replace',
      ]),
    );
  });

  it('POST /clean-jobs 创建清洗任务', async () => {
    const res = await call('/clean-jobs', {
      method: 'POST',
      body: JSON.stringify({
        jobCode: cleanJobCode,
        jobName: '清洗测试任务',
        entityCode,
        status: 1,
        intervalMin: 0,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.jobCode).toBe(cleanJobCode);
    expect(res.body.data.status).toBe(1);
  });

  it('POST /clean-jobs/:id/rules 创建清洗规则', async () => {
    const list = await call('/clean-jobs?keyword=' + cleanJobCode);
    const jobId = list.body.data.list[0].id;

    const res = await call(`/clean-jobs/${jobId}/rules`, {
      method: 'POST',
      body: JSON.stringify({
        ruleType: 'trim',
        targetField: 'asset_code',
        sortNo: 1,
        status: 1,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.ruleType).toBe('trim');

    const rules = await call(`/clean-jobs/${jobId}/rules`);
    expect(rules.status).toBe(200);
    expect(rules.body.data.length).toBe(1);
  });

  it('清洗规则按任务实体校验字段（机房不允许 management_ip）', async () => {
    const created = await call('/clean-jobs', {
      method: 'POST',
      body: JSON.stringify({
        jobCode: dcCleanJobCode,
        jobName: '机房清洗任务',
        entityCode: 'datacenter',
        status: 1,
        intervalMin: 0,
      }),
    });
    expect(created.status).toBe(200);
    const jobId = created.body.data.id;

    const bad = await call(`/clean-jobs/${jobId}/rules`, {
      method: 'POST',
      body: JSON.stringify({ ruleType: 'trim', targetField: 'management_ip', sortNo: 1, status: 1 }),
    });
    expect(bad.status).toBe(400);
    expect(bad.body.errorCode).toBe('DG-4001');
    expect(JSON.stringify(bad.body)).toContain('不适用于实体 datacenter');

    const ok = await call(`/clean-jobs/${jobId}/rules`, {
      method: 'POST',
      body: JSON.stringify({ ruleType: 'trim', targetField: 'asset_name', sortNo: 1, status: 1 }),
    });
    expect(ok.status).toBe(200);
  });

  it('POST /clean-jobs/:id/dry-run 试运行（不落库）', async () => {
    const list = await call('/clean-jobs?keyword=' + cleanJobCode);
    const jobId = list.body.data.list[0].id;

    const res = await call(`/clean-jobs/${jobId}/dry-run`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(res.body.data.dryRun).toBe(true);
    expect(res.body.data.total).toBeGreaterThan(0);
    expect(res.body.data.resultId).toBe(null);
    expect(res.body.data.changes.length).toBeGreaterThan(0);
    const detail = res.body.data.changes.find((item) => item.assetCode === ' SRV-001 ');
    expect(detail.changes[0]).toMatchObject({ field: 'asset_code', before: ' SRV-001 ', after: 'SRV-001' });
  });

  it('POST /clean-jobs/:id/run 执行清洗（需 execute 权限）', async () => {
    const list = await call('/clean-jobs?keyword=' + cleanJobCode);
    const jobId = list.body.data.list[0].id;

    const res = await call(`/clean-jobs/${jobId}/run`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(res.body.data.message).toBe('完成');
    expect(res.body.data.total).toBeGreaterThan(0);
    expect(typeof res.body.data.batchId).toBe('string');
    expect(res.body.data.batchId.startsWith('C')).toBe(true);
    expect(res.body.data.resultId).toBeGreaterThan(0);
    expect(res.body.data.jobId).toBe(jobId);
    expect(res.body.data.changeCount).toBe(
      res.body.data.changes.reduce((sum, item) => sum + item.changes.length, 0),
    );
    expect(res.body.data.changes[0].changes[0]).toHaveProperty('before');
    expect(res.body.data.changes[0].changes[0]).toHaveProperty('after');
    expect(res.body.data.startTime).toBeTruthy();
    expect(res.body.data.endTime).toBeTruthy();
    cleanResultId = res.body.data.resultId;

    const edges = await query(
      `SELECT upstream_type, upstream_id, downstream_type, downstream_id
         FROM dg_lineage WHERE batch_id = ?`,
      [res.body.data.batchId],
    );
    expect(edges.length).toBeGreaterThan(0);
    expect(edges.every((edge) =>
      (edge.upstream_type !== 'clean' || edge.upstream_id === String(jobId)) &&
      (edge.downstream_type !== 'clean' || edge.downstream_id === String(jobId))
    )).toBe(true);
  });

  it('GET /clean-results 分页与详情返回 camelCase 变更历史', async () => {
    const list = await call('/clean-jobs?keyword=' + cleanJobCode);
    const jobId = list.body.data.list[0].id;
    const paged = await call(`/clean-results?jobId=${jobId}&page=1&pageSize=10`);
    expect(paged.status).toBe(200);
    expect(paged.body.data.total).toBeGreaterThanOrEqual(1);
    expect(paged.body.data.list[0].changes).toBeInstanceOf(Array);
    const detail = await call(`/clean-results/${cleanResultId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.resultId).toBe(cleanResultId);
    expect(detail.body.data.jobId).toBe(jobId);
    expect(detail.body.data.changeCount).toBe(
      detail.body.data.changes.reduce((sum, item) => sum + item.changes.length, 0),
    );
  });

  it('operator 角色缺少 execute 权限', async () => {
    const list = await call('/clean-jobs?keyword=' + cleanJobCode);
    const jobId = list.body.data.list[0].id;

    const res = await call(`/clean-jobs/${jobId}/run`, {
      method: 'POST',
      headers: { 'X-DG-Role': 'viewer', 'X-DG-User': 'u1' },
    });
    expect(res.status).toBe(403);
  });

  // ===== Quality Jobs =====

  let firstRuleId = 0;
  let secondRuleId = 0;

  it('POST /quality-jobs 创建质量任务', async () => {
    const rules = await query(
      `SELECT id FROM dg_business_rule
        WHERE target_entity = ? AND deleted = 0 AND rule_code IN (?, ?) ORDER BY id ASC`,
      [entityCode, 'rule_req_code_' + stamp, 'rule_ip_' + stamp],
    );
    expect(rules.length).toBeGreaterThanOrEqual(2);
    firstRuleId = rules[0].id;
    secondRuleId = rules[1].id;

    const res = await call('/quality-jobs', {
      method: 'POST',
      body: JSON.stringify({
        jobCode: qJobCode,
        jobName: '质量测试任务',
        entityCode,
        ruleIds: [firstRuleId, secondRuleId],
        status: 1,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.body.data.jobCode).toBe(qJobCode);
    expect(res.body.data.ruleIds.length).toBe(2);
  });

  it('POST /quality-jobs 引用不存在的 ruleId 被拒', async () => {
    const res = await call('/quality-jobs', {
      method: 'POST',
      body: JSON.stringify({
        jobCode: `qq_bad_${stamp.toLowerCase()}`,
        jobName: '坏引用',
        entityCode,
        ruleIds: [999999],
      }),
    });
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe('DG-4001');
  });

  it('POST /quality-jobs/:id/run 执行质量（验收门禁）', async () => {
    const list = await call('/quality-jobs?keyword=' + qJobCode);
    const jobId = list.body.data.list[0].id;

    const res = await call(`/quality-jobs/${jobId}/run`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(res.body.data.success ?? true).toBe(true);
    const d = res.body.data;
    expect(typeof d.score).toBe('number');
    expect(d.score).toBeGreaterThanOrEqual(0);
    expect(d.failCount).toBeGreaterThanOrEqual(0);
    expect(d.issues).toBeInstanceOf(Array);
    expect(d.batchId.startsWith('Q')).toBe(true);
    // 至少有一条：服务器 B 的 asset_code 为空（违反 required）+ management_ip 非法
    expect(d.failCount).toBeGreaterThanOrEqual(1);

    const jobs = await query('SELECT last_status FROM dg_quality_job WHERE id = ?', [jobId]);
    expect(jobs[0].last_status).toBe('success');
    const edges = await query(
      `SELECT upstream_type, upstream_id, downstream_id
         FROM dg_lineage WHERE batch_id = ?`,
      [d.batchId],
    );
    expect(edges.length).toBeGreaterThan(0);
    expect(edges.every((edge) =>
      edge.upstream_type !== 'quality' || edge.upstream_id === String(jobId)
    )).toBe(true);
  });

  it('GET /quality-results?jobId=xxx 分页查询（验收门禁）', async () => {
    const jobList = await call('/quality-jobs?keyword=' + qJobCode);
    const jobId = jobList.body.data.list[0].id;

    const res = await call(`/quality-results?jobId=${jobId}&page=1&pageSize=10`);
    expect(res.status).toBe(200);
    expect(res.body.data.list.length).toBeGreaterThanOrEqual(1);
    const first = res.body.data.list[0];
    expect(first.issueCount).toBeGreaterThanOrEqual(1);
    // issues_json 至少有 1 条
    expect(first.issues).toBeInstanceOf(Array);
    expect(first.issues.length).toBe(first.issueCount);
    expect(first.ruleResults).toBeInstanceOf(Array);
    expect(first.ruleResults.length).toBe(2);
    expect(first.issues[0]).toHaveProperty('ruleId');
    expect(first.issues[0]).toHaveProperty('ruleName');
  });

  // ===== Lineage =====

  it('GET /lineage/constants 返回节点类型', async () => {
    const res = await call('/lineage/constants');
    expect(res.status).toBe(200);
    expect(res.body.data.nodeTypes).toEqual(
      expect.arrayContaining([
        'source',
        'metadata',
        'asset',
        'import',
        'clean',
        'quality',
        'ledger',
      ]),
    );
    expect(res.body.data.directions.map((item) => item.value)).toEqual(['up', 'down', 'both']);
    expect(res.body.data.depths).toEqual([1, 2, 3, 4, 5]);
  });

  it('GET /lineage 非法参数返回 400', async () => {
    const res = await call('/lineage?nodeType=bad&nodeId=1');
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe('DG-4001');

    const invalidDepth = await call('/lineage?nodeType=asset&nodeId=1&direction=both&depth=6');
    expect(invalidDepth.status).toBe(400);
    expect(invalidDepth.body.errorCode).toBe('DG-4001');
  });

  it('GET /lineage direction=both 无连线时保留中心锚点', async () => {
    const nodeId = `isolated_${stamp}`;
    const res = await call(`/lineage?nodeType=ledger&nodeId=${nodeId}&direction=both&depth=5`);
    expect(res.status).toBe(200);
    expect(res.body.data.direction).toBe('both');
    expect(res.body.data.edges).toEqual([]);
    expect(res.body.data.nodes).toEqual([
      expect.objectContaining({
        type: 'ledger',
        id: nodeId,
        layer: 0,
        direction: 'center',
        label: `ledger:${nodeId}`,
        details: {},
      }),
    ]);
  });

  it('GET /lineage/nodes 搜索资产并写操作审计', async () => {
    const assets = await query(
      `SELECT id FROM dg_asset
        WHERE entity_type = 'device' AND itop_class = 'Server' AND asset_code = 'SRV-001'
          AND external_id LIKE ? AND deleted = 0`,
      [`%${stamp}%`],
    );
    const assetId = String(assets[0]?.id || '');
    expect(assetId).not.toBe('');

    const res = await call('/lineage/nodes?keyword=SRV-001&nodeType=asset&limit=20');
    expect(res.status).toBe(200);
    const item = res.body.data.list.find((node) => node.nodeId === assetId);
    expect(item).toEqual({
      nodeType: 'asset',
      nodeId: assetId,
      label: '服务器 A',
      description: expect.any(String),
    });

    const logs = await query(
      `SELECT operator, action, resource, result FROM dg_operation_log
        WHERE request_id = ? ORDER BY id DESC LIMIT 1`,
      [res.body.traceId],
    );
    expect(logs[0]).toMatchObject({
      operator: 'tester',
      action: 'search',
      resource: 'lineage',
      result: 'success',
    });
  });

  it('GET /lineage/nodes limit 超出范围返回 400', async () => {
    const res = await call('/lineage/nodes?limit=51');
    expect(res.status).toBe(400);
    expect(res.body.errorCode).toBe('DG-4001');
  });

  it('GET /lineage?nodeType=asset&nodeId=<id>&direction=up&depth=2（验收门禁）', async () => {
    const assets = await query(
      `SELECT id FROM dg_asset
        WHERE entity_type = 'device' AND itop_class = 'Server' AND asset_code = 'SRV-001'
          AND external_id LIKE ? AND deleted = 0`,
      [`%${stamp}%`],
    );
    const assetId = String(assets[0]?.id || '');
    if (!assetId) {
      console.log('[lineage] 未找到 seed asset，跳过');
      return;
    }

    const res = await call(`/lineage?nodeType=asset&nodeId=${assetId}&direction=up&depth=2`);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.nodes).toBeInstanceOf(Array);
    expect(d.edges).toBeInstanceOf(Array);
    expect(d.focus).toEqual({ type: 'asset', id: assetId });
    expect(d.direction).toBe('up');
    expect(d.depth).toBe(2);
    // 焦点节点必须在返回里
    const focusExists = d.nodes.some((n) => n.type === 'asset' && n.id === assetId);
    expect(focusExists).toBe(true);
  });

  it('导入批次节点可通过资产上游追溯、批次追溯与搜索解析', async () => {
    const assets = await query(
      `SELECT id FROM dg_asset
        WHERE entity_type = 'device' AND itop_class = 'Server' AND asset_code = 'SRV-001'
          AND external_id LIKE ? AND deleted = 0`,
      [`%${stamp}%`],
    );
    const assetId = String(assets[0]?.id || '');
    expect(assetId).not.toBe('');

    const sources = await query(
      `SELECT id FROM dg_metadata_source WHERE source_code = 'local_import' AND deleted = 0 LIMIT 1`,
    );
    expect(sources).toHaveLength(1);
    await query(
      `INSERT INTO dg_import_task
         (import_code, entity_code, source_id, import_mode, file_name, file_size, file_content,
          file_md5, template_version, total_count, valid_count, invalid_count,
          insert_count, update_count, skip_count, run_status, batch_id, operator,
          start_time, end_time, create_time, update_time, create_by, update_by)
       VALUES (?, 'device', ?, 'upsert', 'device.csv', 128, ?, ?, 'v1',
               1, 1, 0, 1, 0, 0, 'success', ?, 'tester',
               NOW(), NOW(), NOW(), NOW(), 'tester', 'tester')`,
      [importCode, sources[0].id, 'asset_code\nSRV-001', '0'.repeat(32), importBatch],
    );
    const importRows = await query('SELECT id FROM dg_import_task WHERE import_code = ?', [
      importCode,
    ]);
    const importId = String(importRows[0].id);
    await query(
      `INSERT INTO dg_lineage
         (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time)
       VALUES (?, 'import', 'import', ?, 'asset', ?, NOW())`,
      [importBatch, importId, assetId],
    );

    const up = await call(`/lineage?nodeType=asset&nodeId=${assetId}&direction=up&depth=2`);
    expect(up.status).toBe(200);
    const importNode = up.body.data.nodes.find(
      (node) => node.type === 'import' && node.id === importId,
    );
    expect(importNode).toMatchObject({ layer: 1, label: 'device.csv' });
    expect(importNode.details).toMatchObject({
      importCode,
      entityCode: 'device',
      runStatus: 'success',
      operator: 'tester',
      batchId: importBatch,
    });

    const batchRes = await call(`/lineage/batches?batchId=${importBatch}`);
    expect(batchRes.status).toBe(200);
    const batch = batchRes.body.data;
    expect(batch).toMatchObject({
      batchId: importBatch,
      edgeCount: 1,
      nodeCount: 2,
      truncated: false,
      jobTypes: ['import'],
    });
    expect(batch.nodes.find((node) => node.type === 'import').label).toBe('device.csv');

    const search = await call(`/lineage/nodes?nodeType=import&keyword=${importCode}`);
    expect(search.status).toBe(200);
    expect(search.body.data.list.map((item) => item.nodeId)).toContain(importId);
  });

  it('台账快照节点可被解析且不因缺少 deleted 列报错', async () => {
    await query(
      `INSERT INTO dg_asset_ledger (snapshot_date, entity_type, external_id, payload_json, create_time)
       VALUES (CURDATE(), 'device', ?, ?, NOW())`,
      [ledgerExternalId, JSON.stringify({ asset_code: 'SRV-001' })],
    );
    const ledgerRows = await query(
      'SELECT id, snapshot_date FROM dg_asset_ledger WHERE external_id = ?',
      [ledgerExternalId],
    );
    const ledgerId = String(ledgerRows[0].id);
    const snapshotDate = String(ledgerRows[0].snapshot_date).slice(0, 10);

    const qualityJobs = await query('SELECT id FROM dg_quality_job WHERE job_code = ?', [
      qJobCode,
    ]);
    expect(qualityJobs).toHaveLength(1);
    await query(
      `INSERT INTO dg_lineage
         (batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time)
       VALUES (?, 'quality', 'quality', ?, 'ledger', ?, NOW())`,
      [ledgerBatch, String(qualityJobs[0].id), ledgerId],
    );

    const res = await call(`/lineage?nodeType=ledger&nodeId=${ledgerId}&direction=up&depth=1`);
    expect(res.status).toBe(200);
    const center = res.body.data.nodes.find(
      (node) => node.type === 'ledger' && node.id === ledgerId,
    );
    expect(center).toMatchObject({
      layer: 0,
      direction: 'center',
      label: `台账快照 ${snapshotDate} device`,
    });
    expect(center.details).toEqual({
      snapshotDate,
      entityType: 'device',
      externalId: ledgerExternalId,
    });

    const batchRes = await call(`/lineage/batches?batchId=${ledgerBatch}`);
    expect(batchRes.status).toBe(200);
    expect(batchRes.body.data.edgeCount).toBe(1);
    expect(
      batchRes.body.data.nodes.find((node) => node.type === 'ledger').details.snapshotDate,
    ).toBe(snapshotDate);
  });

  it('GET /lineage/batches 参数校验', async () => {
    const missing = await call('/lineage/batches');
    expect(missing.status).toBe(400);
    expect(missing.body.errorCode).toBe('DG-4001');

    const tooMany = await call('/lineage/batches?batchId=ABC&limit=2001');
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.errorCode).toBe('DG-4001');
  });

  // ===== 资产质量状态更新 =====

  it('资产 quality_status 被更新', async () => {
    const rows = await query(
      `SELECT entity_type, asset_code, quality_status FROM dg_asset
        WHERE entity_type = 'device' AND itop_class = 'Server' AND external_id LIKE ? AND deleted = 0
        ORDER BY asset_code ASC`,
      [`%${stamp}%`],
    );
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const hasChecked = rows.some((r) => r.quality_status !== 'unchecked');
    expect(hasChecked).toBe(true);

    // 有 asset_code 为空的资产（服务器 B）应该是 fail
    const failRow = rows.find((r) => !r.asset_code || r.asset_code === '');
    if (failRow) {
      expect(failRow.quality_status).toBe('fail');
    }
  });
});
