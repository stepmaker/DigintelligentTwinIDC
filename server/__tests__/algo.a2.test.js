/** A2 算法治理：门禁判定、溯源校验、审批复核与导出的纯函数单元测试（不依赖 MySQL）。 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  compareValues,
  matchScope,
  selectApplicableRules,
  evaluateRule,
  evaluateGate,
  gateExpireAt,
  isGateExpired,
  diffSemanticFields,
  validateReview,
  nextApprovalConclusion,
  requiredApprovals,
  buildReviewProgress,
} = require('../algo/engines/gate.js');
const {
  buildGateRunCsv,
  buildTraceability,
  resolveLifecycleTarget,
} = require('../algo/modules/gate.js');

const SHA = 'a'.repeat(40);
const CHECKSUM = 'b'.repeat(64);

function buildRule(overrides = {}) {
  return {
    ruleCode: 'G-ACC-80',
    ruleName: '离线准确率',
    gateType: 'offline',
    metricCode: 'accuracy',
    compareOp: '>=',
    thresholdValue: 0.8,
    scopeType: 'global',
    scopeValue: null,
    requiredFlag: 1,
    version: 1,
    status: 1,
    ...overrides,
  };
}

function buildDataset(overrides = {}) {
  return {
    id: 1,
    dataset_code: 'DS-S-05',
    dataset_name: 'S-05 冻结评估集',
    version: 1,
    status: 'frozen',
    checksum: CHECKSUM,
    sample_count: 200,
    ...overrides,
  };
}

function buildPackage(overrides = {}) {
  return {
    package_no: 'PKG-S05-0001',
    verify_status: 'verified',
    requirements_checksum: 'c'.repeat(64),
    signature: null,
    sbom_json: JSON.stringify({ components: [{ name: 'numpy', version: '1.26.4' }] }),
    manifest_json: JSON.stringify({ metrics: { accuracy: 0.83 } }),
    ...overrides,
  };
}

describe('A2 比较符边界', () => {
  it('实测值等于阈值时 >= 判定通过', () => {
    expect(compareValues('>=', 0.8, 0.8)).toBe(true);
    expect(compareValues('>=', 0.7999, 0.8)).toBe(false);
  });

  it('实测值等于阈值时 <= 判定通过', () => {
    expect(compareValues('<=', 500, 500)).toBe(true);
    expect(compareValues('<=', 500.001, 500)).toBe(false);
  });

  it('== 容忍浮点误差', () => {
    expect(compareValues('==', 0.1 + 0.2, 0.3)).toBe(true);
    expect(compareValues('==', 0.3, 0.31)).toBe(false);
  });

  it('exists 只判断是否存在，布尔 false 视为不存在', () => {
    expect(compareValues('exists', true, null)).toBe(true);
    expect(compareValues('exists', 0, null)).toBe(true);
    expect(compareValues('exists', '', null)).toBe(false);
    expect(compareValues('exists', false, null)).toBe(false);
    expect(compareValues('exists', null, null)).toBe(false);
  });

  it('不支持的比较符直接报错', () => {
    expect(() => compareValues('!=', 1, 1)).toThrow('不支持的门禁比较符');
  });
});

describe('A2 规则作用域匹配', () => {
  it('global 规则对所有上下文生效', () => {
    expect(matchScope(buildRule(), {})).toBe(true);
  });

  it('scene/algo/risk 规则仅在取值一致时生效', () => {
    expect(matchScope(buildRule({ scopeType: 'scene', scopeValue: 'S-05' }), { sceneCode: 'S-05' })).toBe(true);
    expect(matchScope(buildRule({ scopeType: 'scene', scopeValue: 'S-05' }), { sceneCode: 'S-03' })).toBe(false);
    expect(matchScope(buildRule({ scopeType: 'algo', scopeValue: 'MODEL-S-05' }), { algoCode: 'MODEL-S-05' })).toBe(true);
    expect(matchScope(buildRule({ scopeType: 'risk', scopeValue: '1' }), { riskLevel: 1 })).toBe(true);
    expect(matchScope(buildRule({ scopeType: 'risk', scopeValue: '1' }), { riskLevel: 2 })).toBe(false);
  });

  it('停用规则不参与判定', () => {
    const rules = [buildRule({ status: 0 }), buildRule({ ruleCode: 'G-R', metricCode: 'recall', ruleName: '召回率' })];
    expect(selectApplicableRules(rules, {}).map((rule) => rule.ruleCode)).toEqual(['G-R']);
  });
});

describe('A2 三态判定', () => {
  const context = { algoCode: 'MODEL-S-05', sceneCode: 'S-05', riskLevel: 2 };

  it('全部必需项达标返回 pass', () => {
    const decision = evaluateGate(
      [buildRule(), buildRule({ ruleCode: 'G-RECALL-75', metricCode: 'recall', ruleName: '召回率', thresholdValue: 0.75 })],
      { accuracy: 0.83, recall: 0.8 },
      { context },
    );
    expect(decision.result).toBe('pass');
    expect(decision.summary.pass).toBe(2);
    expect(decision.blockedReasons).toEqual([]);
  });

  it('必需项不达标返回 blocked 并给出建议动作', () => {
    const decision = evaluateGate([buildRule()], { accuracy: 0.72 }, { context });
    expect(decision.result).toBe('blocked');
    expect(decision.blockedReasons).toHaveLength(1);
    expect(decision.blockedReasons[0].suggestion).toContain('离线评估');
  });

  it('缺少实测值返回 insufficient 且不得视为通过', () => {
    const decision = evaluateGate([buildRule()], {}, { context });
    expect(decision.result).toBe('insufficient');
    expect(decision.blockedReasons[0].message).toContain('缺少');
  });

  it('阻断优先于样本不足', () => {
    const decision = evaluateGate(
      [buildRule(), buildRule({ ruleCode: 'G-P95', metricCode: 'p95_latency_ms', ruleName: 'P95 时延', gateType: 'perf', compareOp: '<=', thresholdValue: 500 })],
      { accuracy: 0.7 },
      { context },
    );
    expect(decision.result).toBe('blocked');
    expect(decision.summary.fail).toBe(1);
    expect(decision.summary.missing).toBe(1);
  });

  it('空规则集返回 insufficient 并提示样本不足', () => {
    const decision = evaluateGate([], { accuracy: 0.9 }, { context });
    expect(decision.result).toBe('insufficient');
    expect(decision.blockedReasons[0].message).toContain('样本不足');
  });

  it('未接入指标标记 not_applicable 且不参与阻断', () => {
    const decision = evaluateGate(
      [buildRule(), buildRule({ ruleCode: 'G-UNIT-COV', metricCode: 'unit_coverage', ruleName: '覆盖率', gateType: 'unit', thresholdValue: 0.6 })],
      { accuracy: 0.9 },
      { context },
    );
    expect(decision.result).toBe('pass');
    expect(decision.summary.notApplicable).toBe(1);
  });

  it('非必需项不达标不阻断，但明细如实记录', () => {
    const decision = evaluateGate(
      [buildRule(), buildRule({ ruleCode: 'G-F1', metricCode: 'f1', ruleName: 'F1', thresholdValue: 0.9, requiredFlag: 0 })],
      { accuracy: 0.9, f1: 0.5 },
      { context },
    );
    expect(decision.result).toBe('pass');
    expect(decision.summary.fail).toBe(1);
  });

  it('作用域不匹配的一级风险规则不参与二级算法判定', () => {
    const riskRule = buildRule({
      ruleCode: 'G-EXP-TOP3',
      metricCode: 'explain_topk',
      ruleName: '可解释归因 Top-N',
      gateType: 'explain',
      compareOp: 'exists',
      thresholdValue: null,
      scopeType: 'risk',
      scopeValue: '1',
    });
    const decision = evaluateGate([buildRule(), riskRule], { accuracy: 0.9 }, { context });
    expect(decision.result).toBe('pass');
    expect(decision.checks).toHaveLength(1);
  });

  it('单条规则判定保留实测值与阈值', () => {
    const check = evaluateRule(buildRule({ thresholdValue: '0.800000' }), { accuracy: 0.83 });
    expect(check.actual).toBe(0.83);
    expect(check.thresholdValue).toBe(0.8);
    expect(check.status).toBe('pass');
  });
});

describe('A2 门禁有效期', () => {
  it('过期时间按执行时间加有效期计算', () => {
    expect(gateExpireAt('2026-12-01 08:00:00', 72)).toBe('2026-12-04 08:00:00');
  });

  it('边界时刻未过期，超过即过期', () => {
    const now = new Date('2026-12-04T08:00:00');
    expect(isGateExpired('2026-12-01 08:00:00', 72, now)).toBe(false);
    expect(isGateExpired('2026-12-01 07:59:59', 72, now)).toBe(true);
  });

  it('缺少执行时间视为过期', () => {
    expect(isGateExpired(null, 72)).toBe(true);
  });
});

describe('A2 溯源四元组校验', () => {
  const complete = {
    dataset: buildDataset(),
    features: [{ code: 'cpu_avg_15m', version: 2 }],
    commitSha: SHA,
    pkg: buildPackage(),
    evalRow: { eval_no: 'EV-1', sample_count: 200 },
  };

  it('四元组与评估齐全时通过', () => {
    const trace = buildTraceability(complete);
    expect(trace.complete).toBe(true);
    expect(trace.blockedReasons).toEqual([]);
  });

  it('数据集未冻结时给出冻结建议', () => {
    const trace = buildTraceability({ ...complete, dataset: buildDataset({ status: 'draft' }) });
    expect(trace.complete).toBe(false);
    const item = trace.blockedReasons.find((reason) => reason.ruleName === '数据集冻结与校验和');
    expect(item.message).toContain('必须先冻结');
    expect(item.suggestion).toContain('冻结');
  });

  it('缺提交号、缺算法包、缺评估均逐项说明', () => {
    const trace = buildTraceability({
      dataset: buildDataset(),
      features: [],
      commitSha: null,
      pkg: null,
      evalRow: null,
    });
    expect(trace.complete).toBe(false);
    const names = trace.blockedReasons.map((reason) => reason.ruleName);
    expect(names).toEqual([
      '特征版本集',
      '代码提交号',
      '算法包校验和',
      '冻结评估记录',
    ]);
  });

  it('算法包校验未通过时阻断溯源', () => {
    const trace = buildTraceability({
      ...complete,
      pkg: buildPackage({ verify_status: 'failed' }),
    });
    expect(trace.complete).toBe(false);
    expect(trace.blockedReasons[0].message).toContain('必须先通过校验');
  });
});

describe('A2 生命周期联动', () => {
  it('pass 时从 draft 经 developing 流转到 gated', () => {
    const plan = resolveLifecycleTarget('draft', 'pass');
    expect(plan.target).toBe('gated');
    expect(plan.changed).toBe(true);
    expect(plan.steps).toEqual(['draft', 'developing', 'gated']);
  });

  it('pass 时已是 gated 不重复流转', () => {
    expect(resolveLifecycleTarget('gated', 'pass')).toMatchObject({ target: 'gated', changed: false });
  });

  it('blocked 时回流 developing', () => {
    expect(resolveLifecycleTarget('gated', 'blocked')).toMatchObject({ target: 'developing', changed: true });
  });

  it('insufficient 不改变生命周期', () => {
    expect(resolveLifecycleTarget('developing', 'insufficient')).toMatchObject({
      target: 'developing',
      changed: false,
    });
  });
});

describe('A2 规则版本化', () => {
  it('阈值变化触发升版本', () => {
    const changed = diffSemanticFields(buildRule(), buildRule({ thresholdValue: 0.85 }));
    expect(changed).toContain('thresholdValue');
  });

  it('数据库 DECIMAL 字符串与数字等同不触发升版本', () => {
    const changed = diffSemanticFields(buildRule({ thresholdValue: '0.800000' }), buildRule({ thresholdValue: 0.8 }));
    expect(changed).toEqual([]);
  });

  it('仅备注与名称变化不升版本', () => {
    const changed = diffSemanticFields(
      buildRule({ note: '旧说明' }),
      buildRule({ note: '新说明', ruleName: '离线准确率（新）' }),
    );
    expect(changed).toEqual([]);
  });

  it('必需项与作用域变化触发升版本', () => {
    const changed = diffSemanticFields(
      buildRule(),
      buildRule({ requiredFlag: 0, scopeType: 'scene', scopeValue: 'S-05' }),
    );
    expect(changed).toEqual(['scopeType', 'scopeValue', 'requiredFlag']);
  });
});

describe('A2 双人复核', () => {
  const base = {
    reviewer: 'engineer',
    submittedBy: 'admin',
    reviewers: [],
    conclusion: 'approve',
    riskLevel: 2,
    itopChangeId: null,
  };

  it('不允许自审自批', () => {
    const error = validateReview({ ...base, operator: 'admin' });
    expect(error.errorCode).toBe('OPS-4096');
  });

  it('同一用户不可重复复核', () => {
    const error = validateReview({
      ...base,
      operator: 'engineer',
      reviewers: [{ user: 'engineer', conclusion: 'approve' }],
    });
    expect(error.errorCode).toBe('OPS-4097');
  });

  it('一级风险通过复核必须携带 iTop 变更单号', () => {
    const error = validateReview({ ...base, operator: 'engineer', riskLevel: 1 });
    expect(error.message).toContain('iTop');
    expect(validateReview({ ...base, operator: 'engineer', riskLevel: 1, itopChangeId: 'C123456' })).toBeNull();
  });

  it('合法复核人通过校验', () => {
    expect(validateReview({ ...base, operator: 'engineer' })).toBeNull();
  });

  it('拒绝结论必须为 approve/reject', () => {
    expect(validateReview({ ...base, operator: 'engineer', conclusion: 'agree' }).errorCode).toBe('OPS-4001');
  });

  it('两人通过后审批结论为 approved', () => {
    expect(nextApprovalConclusion([{ conclusion: 'approve' }], 2)).toBe('pending');
    expect(nextApprovalConclusion([{ conclusion: 'approve' }, { conclusion: 'approve' }], 2)).toBe('approved');
  });

  it('任一人拒绝即 rejected', () => {
    expect(
      nextApprovalConclusion([{ conclusion: 'approve' }, { conclusion: 'reject' }], 2),
    ).toBe('rejected');
  });

  it('一级风险至少需要两名复核人', () => {
    expect(requiredApprovals(1, 1)).toBe(2);
    expect(requiredApprovals(2, 2)).toBe(2);
    expect(requiredApprovals(2, 3)).toBe(3);
  });

  it('复核进度可计算剩余人数', () => {
    const progress = buildReviewProgress([{ user: 'engineer', conclusion: 'approve' }], 2);
    expect(progress).toMatchObject({ required: 2, approved: 1, remaining: 1 });
  });
});

describe('A2 门禁明细导出', () => {
  it('CSV 带 UTF-8 BOM 且逗号引号被转义', () => {
    const csv = buildGateRunCsv([
      {
        gateRunNo: 'GR-1',
        algoCode: 'MODEL-S-05',
        modelName: '根因分析模型',
        modelVersion: '1.2.0',
        result: 'blocked',
        summary: { pass: 2, fail: 1, missing: 0 },
        blockedReasonText: '准确率 0.72 不满足 >= 0.8',
        executedBy: 'admin',
        executedAt: '2026-12-09 10:00:00',
        expireAt: '2026-12-12 10:00:00',
      },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"GR-1"');
    expect(csv).toContain('不满足 >= 0.8');
    expect(csv.split('\r\n')).toHaveLength(2);
  });

  it('含双引号的文本被正确转义', () => {
    const csv = buildGateRunCsv([
      {
        gateRunNo: 'GR-2',
        result: 'pass',
        summary: {},
        blockedReasonText: '备注为 "样本不足"',
      },
    ]);
    expect(csv).toContain('"备注为 ""样本不足"""');
  });
});
