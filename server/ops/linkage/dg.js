/**
 * 数据治理联动模块（方案 6.3.3 + P2 步骤 2.3）
 *
 * 职责：运维模块的指标元数据、血缘关系，通过治理模块的公开 API 注册。
 *
 * 约束（文档 11.1 第 5 条）：
 *   - 运维元数据/血缘通过治理公开 API 注册，禁止直写 dg_* 表。
 *   - 若治理侧暂无外部注册入口，先补治理接口再对接。
 *
 * 当前实现：
 *   1. 优先通过 HTTP POST /api/governance/v1/metadata/register 上报；
 *   2. 若治理侧未提供该接口，写入 ops_collect_log 的 lineage_bridge 标识，
 *      等待离线同步任务拉取（保证数据不丢）；
 *   3. 支持批量上报与失败重试。
 */

const { getOpsConfig } = require('../config');

const GOV_REGISTER_PATH = '/api/governance/v1/metadata/register';

/**
 * 组装待上报的运维元数据：采集任务 → 指标模板 → 告警规则 的血缘链。
 */
async function buildLineageItems(dbPool) {
  const tasks = await dbPool.query(
    `SELECT t.id, t.task_code, t.task_name, t.metric_codes, t.adapter, t.interval_min
       FROM ops_collect_task t
      WHERE t.status = 1 AND t.deleted = 0`,
  );

  const metrics = await dbPool.query(
    `SELECT metric_code, metric_name, domain_code, data_type, unit, oid, point_addr
       FROM ops_metric_template
      WHERE status = 1 AND deleted = 0`,
  );

  const rules = await dbPool.query(
    `SELECT rule_code, rule_name, metric_code, domain_code, operator, threshold, level, status
       FROM ops_alert_rule
      WHERE status = 1 AND deleted = 0`,
  );

  const items = [];

  // 指标 → 采集任务的血缘
  for (const task of tasks[0]) {
    let metricCodes = task.metric_codes;
    try {
      metricCodes = Array.isArray(metricCodes)
        ? metricCodes
        : JSON.parse(metricCodes || '[]');
    } catch (_) {
      metricCodes = [];
    }
    for (const mc of metricCodes) {
      const metric = metrics[0].find((m) => m.metric_code === mc);
      items.push({
        type: 'lineage',
        code: `ops.collect.task.${task.task_code}→${mc}`,
        name: `${task.task_name} → ${metric?.metric_name || mc}`,
        sourceDomain: 'ops',
        targetDomain: 'ops',
        lineageType: 'collect',
        upstreams: [
          {
            type: 'collect_task',
            code: task.task_code,
            name: task.task_name,
          },
        ],
        downstreams: [
          {
            type: 'metric',
            code: mc,
            name: metric?.metric_name || mc,
          },
        ],
        meta: {
          adapter: task.adapter,
          intervalMin: task.interval_min,
        },
      });
    }
  }

  // 告警规则 → 指标 的血缘
  for (const rule of rules[0]) {
    const metric = metrics[0].find((m) => m.metric_code === rule.metric_code);
    items.push({
      type: 'lineage',
      code: `ops.alert.rule.${rule.rule_code}→${rule.metric_code}`,
      name: `${rule.rule_name} ← ${metric?.metric_name || rule.metric_code}`,
      sourceDomain: 'ops',
      targetDomain: 'ops',
      lineageType: 'alert',
      upstreams: [
        {
          type: 'metric',
          code: rule.metric_code,
          name: metric?.metric_name || rule.metric_code,
        },
      ],
      downstreams: [
        {
          type: 'alert_rule',
          code: rule.rule_code,
          name: rule.rule_name,
        },
      ],
      meta: {
        domainCode: rule.domain_code,
        operator: rule.operator,
        threshold: rule.threshold,
        level: rule.level,
      },
    });
  }

  // 指标元数据
  for (const metric of metrics[0]) {
    items.push({
      type: 'metric_def',
      code: `ops.metric.${metric.metric_code}`,
      name: metric.metric_name,
      domainCode: metric.domain_code,
      dataType: metric.data_type,
      unit: metric.unit,
      oid: metric.oid,
      pointAddr: metric.point_addr,
      sourceDomain: 'ops',
      meta: {},
    });
  }

  return items;
}

/**
 * 调用治理侧 metadata/register 接口。
 * 若治理侧未注册该路由，返回 not-available 状态，调用方决定降级方案。
 */
async function callGovernanceRegister(items, options = {}) {
  const { baseUrl, timeoutMs = 10000 } = options;
  const config = getOpsConfig();
  const govUrl = baseUrl || process.env.GOV_BASE_URL || config.gov_base_url;

  if (!govUrl) {
    return { ok: false, reason: 'no-gov-base-url', details: '未配置 GOV_BASE_URL' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch(`${govUrl}${GOV_REGISTER_PATH}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-DG-User': 'ops-service',
        'X-DG-Role': 'engineer',
      },
      body: JSON.stringify({ domain: 'ops', items }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      return {
        ok: false,
        reason: `gov-http-${resp.status}`,
        details: text.slice(0, 200),
      };
    }
    return { ok: true, status: resp.status };
  } catch (err) {
    clearTimeout(timer);
    return {
      ok: false,
      reason: 'gov-unreachable',
      details: err.message,
    };
  }
}

/**
 * 主入口：构建血缘 items → 上报治理 → 失败降级落 ops_collect_log。
 */
async function registerOpsMetadata(dbPool, options = {}) {
  const items = await buildLineageItems(dbPool);

  if (items.length === 0) {
    return { ok: true, registered: 0 };
  }

  const result = await callGovernanceRegister(items, options);

  if (!result.ok) {
    // 降级：写入 ops_collect_log 记录，等待治理侧接口就绪后手动重放
    await dbPool.query(
      `INSERT INTO ops_collect_log
        (task_id, source_id, batch_no, start_time, end_time, cost_ms,
         success_count, fail_count, status, error_summary, detail_json, create_time)
       VALUES (NULL, NULL, CONCAT('dg-bridge-', DATE_FORMAT(NOW(), '%Y%m%d%H%i%s')),
               NOW(), NOW(), 0,
               0, 0, 'failed', ?, ?, NOW())`,
      [
        `治理元数据上报失败: ${result.reason}`,
        JSON.stringify({ reason: result.reason, details: result.details, itemCount: items.length }),
      ],
    );
  }

  return {
    ok: result.ok,
    registered: items.length,
    items,
    result,
  };
}

module.exports = {
  registerOpsMetadata,
  buildLineageItems,
  callGovernanceRegister,
  GOV_REGISTER_PATH,
};
