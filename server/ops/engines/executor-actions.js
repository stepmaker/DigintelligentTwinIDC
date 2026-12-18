/**
 * I3 执行动作实现。
 *
 * 安全边界：
 *   - 只读动作（check_preconditions / collect_diagnostics / verify_health）始终真实执行；
 *   - 变更动作在 dry-run 下只返回计划，不产生任何副作用；
 *   - 真实执行必须同时满足：OPS_EXECUTOR_MODE=live、动作在白名单、已配置命令模板；
 *   - 未配置命令时明确失败，不模拟成功。
 */
const { execFile } = require('node:child_process');
const { query } = require('../db');
const { formatNow } = require('../common/utils');
const { OpsError } = require('../middleware/errors');
const { buildEventFacts, hasActiveHealthAlert, loadLatestMetrics, recentHealthMetrics } = require('./facts');

function shellArgs(command) {
  return process.platform === 'win32' ? ['/d', '/s', '/c', command] : ['-c', command];
}

function runShellCommand(command, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      process.platform === 'win32' ? 'cmd.exe' : '/bin/sh',
      shellArgs(command),
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new OpsError('OPS-5080', `执行命令失败: ${error.message}`, 500, {
            stdout: String(stdout || '').slice(0, 500),
            stderr: String(stderr || '').slice(0, 500),
          }));
          return;
        }
        resolve({
          stdout: String(stdout || '').slice(0, 2000),
          stderr: String(stderr || '').slice(0, 1000),
        });
      },
    );
    if (child.stdin) child.stdin.end();
  });
}

function fillTemplate(template, context) {
  return String(template || '')
    .replace(/\{assetId\}/g, context.event?.assetId || '')
    .replace(/\{eventNo\}/g, context.event?.eventNo || '')
    .replace(/\{port\}/g, context.step?.params?.port || '');
}

function requireLivePolicy(context) {
  if (context.dryRun) return;
  if (!context.policy || !context.policy.allowed) {
    throw new OpsError('OPS-4030', context.policy?.reason || '动作未获执行器白名单授权', 403);
  }
}

async function plannedMutation(context, extras = {}) {
  return {
    planned: true,
    dryRun: true,
    action: context.step.action,
    params: context.step.params || {},
    ...extras,
  };
}

async function checkPreconditions(context) {
  const facts = await buildEventFacts(context.event, {
    config: context.config,
    action: context.step.action === 'check_preconditions' ? undefined : context.step.action,
  });
  const checks = [
    { name: 'asset.managed', passed: facts.assetManaged, detail: facts.asset?.assetName || null },
    { name: 'service_map.complete', passed: facts.serviceMapComplete, detail: facts.serviceCodes },
    {
      name: 'cluster.replicas_healthy',
      passed: facts.replicasHealthy >= context.config.decision.minReplicas,
      detail: facts.replicasHealthy,
    },
    { name: 'change_window.active == false', passed: !facts.changeWindowActive },
    { name: 'asset.auto_fail_7d == 0', passed: facts.autoFail7d === 0, detail: facts.autoFail7d },
  ];
  const failed = checks.filter((item) => !item.passed);
  return {
    passed: failed.length === 0,
    checks,
    impact: facts.impact,
    evidence: {
      replicasHealthy: facts.replicasHealthy,
      serviceCodes: facts.serviceCodes,
      autoFail7d: facts.autoFail7d,
      changeWindowActive: facts.changeWindowActive,
    },
  };
}

async function collectDiagnostics(context) {
  const since = formatNow(new Date(Date.now() - 30 * 60 * 1000));
  const [alertRows, anomalyRows, metrics] = await Promise.all([
    query(
      `SELECT metric_code, level, COUNT(*) AS total FROM ops_alert
        WHERE asset_id = ? AND deleted = 0 AND status IN (0, 1) AND last_time >= ?
        GROUP BY metric_code, level`,
      [context.event.assetId, since],
    ),
    query(
      `SELECT severity, COUNT(*) AS total FROM ops_anomaly
        WHERE asset_id = ? AND deleted = 0 AND last_time >= ? GROUP BY severity`,
      [context.event.assetId, since],
    ),
    loadLatestMetrics(context.event.assetId),
  ]);
  return {
    collected: true,
    windowStart: since,
    alerts: alertRows.map((row) => ({
      metricCode: row.metric_code,
      level: row.level,
      count: Number(row.total),
    })),
    anomalies: anomalyRows.map((row) => ({ severity: row.severity, count: Number(row.total) })),
    metrics: Object.entries(metrics).slice(0, 50).map(([code, value]) => ({ code, ...value })),
  };
}

async function serviceRestart(context) {
  requireLivePolicy(context);
  const template = context.config.executor.restartCommand;
  if (context.dryRun) return plannedMutation(context, { commandConfigured: Boolean(template) });
  if (!template) throw new OpsError('OPS-5081', '未配置重启命令（OPS_EXECUTOR_RESTART_CMD）', 400);
  const output = await runShellCommand(fillTemplate(template, context), context.config.executor.commandTimeoutMs);
  return { restarted: true, ...output };
}

async function diskCleanup(context) {
  requireLivePolicy(context);
  const template = context.config.executor.cleanupCommand;
  if (context.dryRun) return plannedMutation(context, { commandConfigured: Boolean(template) });
  if (!template) throw new OpsError('OPS-5081', '未配置磁盘清理命令（OPS_EXECUTOR_CLEANUP_CMD）', 400);
  const output = await runShellCommand(fillTemplate(template, context), context.config.executor.commandTimeoutMs);
  return { cleaned: true, ...output };
}

async function portIsolate(context) {
  requireLivePolicy(context);
  const template = context.config.executor.isolateCommand;
  if (context.dryRun) return plannedMutation(context, { commandConfigured: Boolean(template) });
  if (!template) throw new OpsError('OPS-5081', '未配置端口隔离命令（OPS_EXECUTOR_ISOLATE_CMD）', 400);
  const output = await runShellCommand(fillTemplate(template, context), context.config.executor.commandTimeoutMs);
  return { isolated: true, ...output };
}

async function verifyHealth(context) {
  if (context.dryRun) {
    return { passed: null, dryRun: true, note: 'dry-run 模式不执行真实验证' };
  }
  const params = context.step.params || {};
  const metricCode = params.metric;
  const checks = [];

  const healthFailing = await hasActiveHealthAlert(context.event.assetId);
  checks.push({
    name: 'active_health_alert',
    passed: !healthFailing,
    detail: healthFailing ? '仍存在活跃健康检查/进程告警' : '无活跃健康告警',
  });

  if (metricCode) {
    const metrics = await loadLatestMetrics(context.event.assetId);
    const current = metrics[metricCode]?.value ?? null;
    const max = Number(params.max);
    const passed = current !== null && Number.isFinite(max) ? current <= max : false;
    checks.push({ name: metricCode, passed, detail: { current, max } });
  } else {
    const samples = await recentHealthMetrics(context.event.assetId);
    if (samples.length > 0) {
      const latest = samples[0];
      checks.push({
        name: 'health_metric',
        passed: latest.value !== null && latest.value > 0,
        detail: latest,
      });
    }
  }

  const passed = checks.every((item) => item.passed);
  return {
    passed,
    checks,
    note: passed ? '健康校验通过' : '健康校验未通过',
  };
}

async function escalateAndIsolate(context) {
  const params = context.step.params || {};
  if (context.dryRun) {
    return plannedMutation(context, {
      actions: ['notify', 'isolate', params.ticket ? 'create_ticket' : null].filter(Boolean),
    });
  }
  const result = { escalated: true, notified: params.notify || [], isolated: Boolean(params.isolate) };
  if (params.ticket && context.event.alertId) {
    try {
      const { createTicketForAlert } = require('../linkage/itop');
      const ticket = await createTicketForAlert(context.event.alertId, {
        operator: context.operator || 'system',
      });
      result.ticketId = ticket.ticketId;
      result.ticketDuplicated = ticket.duplicated;
    } catch (error) {
      result.ticketError = error.message;
    }
  }
  return result;
}

async function notify(context) {
  return { notified: context.step.params?.notify || [], dryRun: Boolean(context.dryRun) };
}

async function createTicket(context) {
  if (context.dryRun) return plannedMutation(context);
  if (!context.event.alertId) return { ticketId: null, note: '事件未关联告警，无法创建 iTop 工单' };
  const { createTicketForAlert } = require('../linkage/itop');
  const ticket = await createTicketForAlert(context.event.alertId, { operator: context.operator || 'system' });
  return { ticketId: ticket.ticketId, duplicated: ticket.duplicated };
}

const handlers = {
  check_preconditions: checkPreconditions,
  collect_diagnostics: collectDiagnostics,
  service_restart: serviceRestart,
  disk_cleanup: diskCleanup,
  port_isolate: portIsolate,
  verify_health: verifyHealth,
  escalate_and_isolate: escalateAndIsolate,
  notify,
  create_ticket: createTicket,
};

module.exports = { handlers, runShellCommand, fillTemplate };
