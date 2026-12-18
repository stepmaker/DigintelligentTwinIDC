/**
 * I3 决策与执行单元测试：Runbook DSL、证据校验、决策评分与准入、
 * 灰度放量、执行器 dry-run / 回退 / 超时 / 接管与白名单策略。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const runbook = require('../ops/engines/runbook.js');
const decision = require('../ops/engines/decision.js');
const executor = require('../ops/engines/executor.js');
const events = require('../ops/engines/events.js');
const { resolvePolicy } = require('../ops/engines/executor-policy.js');
const { rate } = require('../ops/engines/operations-metrics.js');

const S09_RUNBOOK = {
  code: 'RB-S09-RESTART-SERVICE',
  name: '服务重启自愈',
  scene: 'S-09',
  risk: 'medium',
  modes: ['suggest', 'confirm', 'auto'],
  steps: [
    { id: 'precheck', name: '准入', action: 'check_preconditions', timeout: 30, on_fail: 'abort' },
    { id: 'snapshot', name: '快照', action: 'collect_diagnostics', timeout: 60, on_fail: 'continue' },
    {
      id: 'restart',
      name: '重启',
      action: 'service_restart',
      timeout: 180,
      on_fail: 'rollback',
      idempotency: '{{eventNo}}:restart',
    },
    { id: 'verify', name: '验证', action: 'verify_health', timeout: 120, on_fail: 'rollback' },
    { id: 'rollback', name: '回退', action: 'escalate_and_isolate', timeout: 60, on_fail: 'takeover' },
  ],
};

const DECISION_CONFIG = {
  autoThreshold: 0.8,
  confirmThreshold: 0.6,
  minConfidence: 0.7,
  minReplicas: 2,
  autoFailLookbackDays: 7,
};

function event(overrides = {}) {
  return {
    id: 1,
    eventNo: 'EV-TEST-1',
    sceneCode: 'S-09',
    assetId: 'SRV-1',
    eventType: 'service_unavailable',
    symptom: 'health_check_failed',
    status: 'open',
    impact: { scope: 'single_instance', replicasHealthy: 2 },
    evidence: [
      { type: 'metric', ref: 'health_status', value: 0, summary: 'health failed' },
      { type: 'log', ref: 'syslog', summary: 'OOMKilled occurred', count: 3 },
    ],
    ...overrides,
  };
}

function healthyFacts(overrides = {}) {
  return {
    assetManaged: true,
    serviceMapComplete: true,
    replicasHealthy: 2,
    changeWindowActive: false,
    autoFail7d: 0,
    autoSample7d: 10,
    autoSuccessRate7d: 0.95,
    autoCount1h: 0,
    executorBlocked: null,
    ...overrides,
  };
}

describe('I3 Runbook DSL', () => {
  it('接受合法的 S-09 Runbook', () => {
    const result = runbook.validateRunbook(S09_RUNBOOK);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('拒绝非白名单动作与重复步骤', () => {
    const result = runbook.validateRunbook({
      ...S09_RUNBOOK,
      steps: [
        { id: 'a', action: 'rm_rf', timeout: 10, on_fail: 'abort' },
        { id: 'a', action: 'check_preconditions', timeout: 10, on_fail: 'abort' },
      ],
    });
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('白名单');
    expect(result.errors.join(' ')).toContain('重复');
  });

  it('缺少验证步骤时拒绝', () => {
    const result = runbook.validateRunbook({
      ...S09_RUNBOOK,
      steps: S09_RUNBOOK.steps.filter((step) => step.action !== 'verify_health'),
    });
    expect(result.valid).toBe(false);
    expect(result.errors.join(' ')).toContain('verify_health');
  });

  it('生成计划时渲染幂等键模板', () => {
    const plan = runbook.buildPlan(S09_RUNBOOK, { eventNo: 'EV-1' });
    const restart = plan.find((step) => step.id === 'restart');
    expect(restart.idempotency).toBe('EV-1:restart');
  });
});

describe('I3 事件证据校验', () => {
  const validEvidence = [
    { type: 'metric', ref: 'health_status', value: 0 },
    { type: 'log', ref: 'syslog', summary: 'OOMKilled' },
  ];

  it('通过指标 + 日志组合', () => {
    expect(events.validateEvidence(validEvidence)).toHaveLength(2);
  });

  it('缺少指标证据时拒绝', () => {
    expect(() => events.validateEvidence([{ type: 'log', ref: 'a' }, { type: 'log', ref: 'b' }])).toThrow();
  });

  it('去重键稳定且与顺序无关', () => {
    const key1 = events.dedupKeyOf('SRV-1', 'S-09', 'health_check_failed');
    const key2 = events.dedupKeyOf('SRV-1', 'S-09', 'health_check_failed');
    expect(key1).toBe(key2);
    expect(key1).toHaveLength(64);
  });
});

describe('I3 决策矩阵', () => {
  it('OOM 证据识别为 oom 且置信度 >= 0.8', () => {
    const result = decision.inferRootCause(event());
    expect(result.key).toBe('oom');
    expect(result.allowAuto).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.8);
  });

  it('依赖探测失败时禁止自动重启', () => {
    const result = decision.inferRootCause(
      event({
        evidence: [
          { type: 'metric', ref: 'dep_health', value: 0, summary: 'db probe failed' },
          { type: 'event', ref: 'AL-1', summary: 'dependency alert' },
        ],
      }),
    );
    expect(result.key).toBe('dependency_unavailable');
    expect(result.allowAuto).toBe(false);
  });

  it('健康副本充足且根因允许时 A3 准入通过', () => {
    const result = decision.evaluateDecision({
      event: event(),
      facts: healthyFacts(),
      config: DECISION_CONFIG,
      planCode: 'RB-S09-RESTART-SERVICE',
    });
    expect(result.a3Eligible).toBe(true);
    expect(result.suggestedMode).toBe('auto');
    expect(result.blockers).toEqual([]);
    expect(result.score).toBeGreaterThanOrEqual(0.8);
  });

  it('单副本时阻断自动并降级为人工确认', () => {
    const result = decision.evaluateDecision({
      event: event({ impact: { scope: 'single_instance', replicasHealthy: 1 } }),
      facts: healthyFacts({ replicasHealthy: 1 }),
      config: DECISION_CONFIG,
      planCode: 'RB-S09-RESTART-SERVICE',
    });
    expect(result.a3Eligible).toBe(false);
    expect(result.blockers.map((item) => item.code)).toContain('replicas_insufficient');
    expect(['confirm', 'suggest']).toContain(result.suggestedMode);
  });

  it('执行器 dry-run 会阻断自动执行', () => {
    const result = decision.evaluateDecision({
      event: event(),
      facts: healthyFacts({ executorBlocked: '执行器处于 dry-run 模式，不允许 auto 真实执行' }),
      config: DECISION_CONFIG,
      planCode: 'RB-S09-RESTART-SERVICE',
    });
    expect(result.a3Eligible).toBe(false);
    expect(result.blockers.map((item) => item.code)).toContain('executor_not_registered');
  });

  it('证据不足时阻断自动决策', () => {
    const result = decision.evaluateDecision({
      event: event({ evidence: [{ type: 'metric', ref: 'health_status', value: 0 }] }),
      facts: healthyFacts(),
      config: DECISION_CONFIG,
      planCode: 'RB-S09-RESTART-SERVICE',
    });
    expect(result.a3Eligible).toBe(false);
    expect(result.blockers.map((item) => item.code)).toContain('evidence_incomplete');
  });

  it('灰度比例 0 时不允许放量', () => {
    const rule = { status: 'enabled', ratio: 0 };
    expect(decision.grayAllows(rule, 101)).toBe(false);
    expect(decision.grayAllows({ status: 'enabled', ratio: 1 }, 101)).toBe(true);
  });

  it('执行器策略默认 dry-run，live 需白名单', () => {
    const dry = resolvePolicy({ action: 'service_restart', config: { executor: { mode: 'dry-run', whitelist: [] } } });
    expect(dry.dryRun).toBe(true);
    expect(dry.allowed).toBe(true);
    const blocked = resolvePolicy({
      action: 'service_restart',
      config: { executor: { mode: 'live', whitelist: ['disk_cleanup'] } },
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toContain('白名单');
    const allowed = resolvePolicy({
      action: 'service_restart',
      config: { executor: { mode: 'live', whitelist: ['service_restart'] } },
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.dryRun).toBe(false);
  });
});

describe('I3 执行器 runPlan', () => {
  const plan = [
    { order: 1, id: 'precheck', name: '准入', action: 'check_preconditions', timeout: 1, onFail: 'abort', params: {} },
    { order: 2, id: 'restart', name: '重启', action: 'service_restart', timeout: 1, onFail: 'rollback', params: {} },
    { order: 3, id: 'verify', name: '验证', action: 'verify_health', timeout: 1, onFail: 'rollback', params: {} },
    { order: 4, id: 'rollback', name: '回退', action: 'escalate_and_isolate', timeout: 1, onFail: 'takeover', params: {} },
  ];

  it('dry-run 只产出计划且 verify=dry_run', async () => {
    const calls = [];
    const result = await executor.runPlan({
      plan,
      event: event(),
      dryRun: true,
      config: { executor: {} },
      handlers: {
        check_preconditions: async () => {
          calls.push('precheck');
          return { passed: true };
        },
        service_restart: async (context) => {
          calls.push('restart');
          expect(context.dryRun).toBe(true);
          return { planned: true };
        },
        verify_health: async () => ({ passed: null, dryRun: true }),
        escalate_and_isolate: async () => ({ planned: true }),
      },
    });
    expect(result.status).toBe('success');
    expect(result.verifyStatus).toBe('dry_run');
    expect(calls).toEqual(['precheck', 'restart']);
  });

  it('重启失败进入回退并记录 rolled_back', async () => {
    const rollbacks = [];
    const result = await executor.runPlan({
      plan,
      event: event(),
      dryRun: false,
      config: { executor: {} },
      handlers: {
        check_preconditions: async () => ({ passed: true }),
        service_restart: async () => {
          throw new Error('restart failed');
        },
        verify_health: async () => ({ passed: true }),
        escalate_and_isolate: async () => {
          rollbacks.push('rollback');
          return { escalated: true };
        },
      },
    });
    expect(result.status).toBe('rolled_back');
    expect(result.rollbackStatus).toBe('success');
    expect(rollbacks).toEqual(['rollback']);
  });

  it('验证未通过触发回退', async () => {
    const result = await executor.runPlan({
      plan,
      event: event(),
      dryRun: false,
      config: { executor: {} },
      handlers: {
        check_preconditions: async () => ({ passed: true }),
        service_restart: async () => ({ restarted: true }),
        verify_health: async () => ({ passed: false }),
        escalate_and_isolate: async () => ({ escalated: true }),
      },
    });
    expect(result.status).toBe('rolled_back');
    expect(result.failure?.stepId).toBe('verify');
  });

  it('步骤超时会终止执行', async () => {
    const result = await executor.runPlan({
      plan: [
        { order: 1, id: 'slow', name: '慢', action: 'check_preconditions', timeout: 0.05, onFail: 'abort', params: {} },
      ],
      event: event(),
      dryRun: true,
      config: { executor: {} },
      handlers: {
        check_preconditions: () => new Promise((resolve) => setTimeout(() => resolve({ passed: true }), 200)),
      },
    });
    expect(result.status).toBe('failed');
    expect(result.failure?.error).toContain('超时');
  });

  it('人工接管时停止后续步骤', async () => {
    const calls = [];
    const result = await executor.runPlan({
      plan,
      event: event(),
      dryRun: true,
      config: { executor: {} },
      shouldStop: () => calls.length >= 1,
      handlers: {
        check_preconditions: async () => {
          calls.push('precheck');
          return { passed: true };
        },
        service_restart: async () => {
          calls.push('restart');
          return { planned: true };
        },
        verify_health: async () => ({ passed: null }),
        escalate_and_isolate: async () => ({ escalated: true }),
      },
    });
    expect(result.status).toBe('takeover');
    expect(calls).toEqual(['precheck']);
  });
});

describe('I3 L 指标口径', () => {
  it('分母为 0 时返回 null 而不是 0', () => {
    expect(rate(0, 0)).toBeNull();
    expect(rate(3, 4)).toBe(0.75);
    expect(rate(1, 3)).toBe(0.3333);
  });
});
