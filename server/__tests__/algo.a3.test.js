/** A3 发布/影子/归因引擎纯函数单元测试（不依赖 MySQL） */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const releaseEngine = require('../algo/engines/release.js');
const explainEngine = require('../algo/engines/explain.js');

describe('A3 通道流转合法性', () => {
  it('shadow 可无审批启动，canary/active 必须审批', () => {
    expect(releaseEngine.requiresApproval('shadow')).toBe(false);
    expect(releaseEngine.requiresApproval('canary')).toBe(true);
    expect(releaseEngine.requiresApproval('active')).toBe(true);
  });

  it('shadow → canary / active、canary → active 为合法提升', () => {
    expect(releaseEngine.isChannelFlowValid('shadow', 'canary')).toBe(true);
    expect(releaseEngine.isChannelFlowValid('shadow', 'active')).toBe(true);
    expect(releaseEngine.isChannelFlowValid('canary', 'active')).toBe(true);
  });

  it('active → shadow 不合法，已结束通道无法再提升', () => {
    expect(releaseEngine.isChannelFlowValid('active', 'shadow')).toBe(false);
    expect(releaseEngine.isChannelFlowValid('rolled_back', 'shadow')).toBe(false);
    expect(releaseEngine.isChannelFlowValid('shadow', 'shadow')).toBe(false);
  });

  it('任意运行中通道可 rollback / retire', () => {
    expect(releaseEngine.isChannelFlowValid('shadow', 'rolled_back')).toBe(true);
    expect(releaseEngine.isChannelFlowValid('active', 'retired')).toBe(true);
  });
});

describe('A3 影子对比自洽', () => {
  it('窗口起止必须 start < end，最短 15min，最长 24h', () => {
    expect(releaseEngine.validateShadowWindow('2026-12-08 08:00:00', '2026-12-08 08:10:00').ok).toBe(false);
    expect(releaseEngine.validateShadowWindow('2026-12-08 08:10:00', '2026-12-08 08:00:00').ok).toBe(false);
    expect(releaseEngine.validateShadowWindow('2026-12-08 08:00:00', '2026-12-09 09:00:00').ok).toBe(false);
    expect(releaseEngine.validateShadowWindow('2026-12-08 08:00:00', '2026-12-08 09:00:00').ok).toBe(true);
  });

  it('diff_count 不可超过 min(prod, shadow)', () => {
    expect(releaseEngine.validateShadowCounts({ prodCount: 100, shadowCount: 100, diffCount: 120 }).ok).toBe(false);
    expect(releaseEngine.validateShadowCounts({ prodCount: 100, shadowCount: 80, diffCount: 80 }).ok).toBe(true);
  });

  it('prod/shadow 任一为 0 自动 insufficient', () => {
    const result = releaseEngine.validateShadowCounts({ prodCount: 0, shadowCount: 0, diffCount: 0 });
    expect(result.ok).toBe(true);
    expect(result.autoStatus).toBe('insufficient');
  });

  it('缺失 diff_rate 自动按 diff/min 计算', () => {
    const result = releaseEngine.validateShadowCounts({ prodCount: 200, shadowCount: 200, diffCount: 40 });
    expect(result.autoRate).toBeCloseTo(0.2);
  });

  it('classifyShadowStatus 规则：decision_impact 优先于 diff_rate', () => {
    expect(releaseEngine.classifyShadowStatus({ prodCount: 100, shadowCount: 100, diffRate: 0.3, decisionImpact: false })).toBe('drift');
    expect(releaseEngine.classifyShadowStatus({ prodCount: 100, shadowCount: 100, diffRate: 0.05, decisionImpact: true })).toBe('drift');
    expect(releaseEngine.classifyShadowStatus({ prodCount: 100, shadowCount: 100, diffRate: 0.1, decisionImpact: false }, 0.15)).toBe('watch');
    expect(releaseEngine.classifyShadowStatus({ prodCount: 0, shadowCount: 100, diffRate: 0, decisionImpact: false })).toBe('insufficient');
  });
});

describe('A3 提升前置条件', () => {
  const base = {
    currentChannel: 'shadow',
    hasApproval: true,
    isApprovalActive: true,
    shadowStatus: 'ok',
    decisionImpact: false,
    riskLevel: 2,
    hasExplain: false,
    execMode: 'assist',
    hasAutonomy: true,
    minAutonomy: 'A2',
  };

  it('shadow → canary 不检查归因', () => {
    expect(
      releaseEngine.validatePromotion({ ...base, targetChannel: 'canary' }),
    ).toBeNull();
  });

  it('active 目标且 drift 禁止提升', () => {
    const err = releaseEngine.validatePromotion({
      ...base,
      targetChannel: 'active',
      shadowStatus: 'drift',
    });
    expect(err.errorCode).toBe('OPS-4093');
  });

  it('active 目标且 decision_impact 禁止提升', () => {
    const err = releaseEngine.validatePromotion({
      ...base,
      targetChannel: 'active',
      decisionImpact: true,
    });
    expect(err.errorCode).toBe('OPS-4093');
  });

  it('一级风险 active 必须有归因', () => {
    const err = releaseEngine.validatePromotion({
      ...base,
      targetChannel: 'active',
      riskLevel: 1,
      hasExplain: false,
    });
    expect(err.errorCode).toBe('OPS-4001');
  });

  it('无审批时 canary/active 必须有审批', () => {
    const err = releaseEngine.validatePromotion({
      ...base,
      targetChannel: 'active',
      hasApproval: false,
      riskLevel: 1,
      hasExplain: true,
    });
    expect(err.errorCode).toBe('OPS-4092');
  });

  it('审批过期禁止提升', () => {
    const err = releaseEngine.validatePromotion({
      ...base,
      targetChannel: 'canary',
      isApprovalActive: false,
    });
    expect(err.errorCode).toBe('OPS-4095');
  });

  it('一级风险 active 合法：有归因 + 有审批 + 无 drift', () => {
    const err = releaseEngine.validatePromotion({
      ...base,
      targetChannel: 'active',
      riskLevel: 1,
      hasExplain: true,
    });
    expect(err).toBeNull();
  });
});

describe('A3 能力目录过滤', () => {
  it('仅 published 且审批有效才能入目录', () => {
    expect(releaseEngine.isCatalogVisible({ lifecycleStatus: 'published', approvalStatus: 'approved', approvalExpireAt: '2099-12-31 23:59:59' })).toBe(true);
    expect(releaseEngine.isCatalogVisible({ lifecycleStatus: 'approved', approvalStatus: 'approved', approvalExpireAt: '2099-12-31 23:59:59' })).toBe(false);
    expect(releaseEngine.isCatalogVisible({ lifecycleStatus: 'published', approvalStatus: 'pending', approvalExpireAt: '2099-12-31 23:59:59' })).toBe(false);
    expect(releaseEngine.isCatalogVisible({ lifecycleStatus: 'published', approvalStatus: 'approved', approvalExpireAt: '2000-01-01 00:00:00' })).toBe(false);
  });
});

describe('A3 自治等级门槛（auto 模式）', () => {
  it('simulate/assist/shadow 不受门槛限制', () => {
    expect(releaseEngine.meetsAutonomyRequirement('simulate', null, 'A2')).toBe(true);
    expect(releaseEngine.meetsAutonomyRequirement('assist', null, 'A2')).toBe(true);
    expect(releaseEngine.meetsAutonomyRequirement('shadow', null, 'A2')).toBe(true);
  });

  it('auto 模式必须有有效自治等级 ≥ A2', () => {
    expect(releaseEngine.meetsAutonomyRequirement('auto', null, 'A2')).toBe(false);
    expect(releaseEngine.meetsAutonomyRequirement('auto', 'A1', 'A2')).toBe(false);
    expect(releaseEngine.meetsAutonomyRequirement('auto', 'A2', 'A2')).toBe(true);
    expect(releaseEngine.meetsAutonomyRequirement('auto', 'A3', 'A2')).toBe(true);
  });
});

describe('A3 归因 Top-N 校验与 checksum', () => {
  it('降序不通过（贡献绝对值升序）', () => {
    const result = explainEngine.validateTopK([
      { feature: 'cpu', contribution: 0.05 },
      { feature: 'mem', contribution: 0.1 },
    ]);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('降序');
  });

  it('缺失 feature / contribution 报错', () => {
    expect(explainEngine.validateTopK([{ contribution: 0.5 }]).ok).toBe(false);
    expect(explainEngine.validateTopK([{ feature: 'cpu', contribution: 'high' }]).ok).toBe(false);
    expect(explainEngine.validateTopK([]).ok).toBe(false);
  });

  it('重复特征报错', () => {
    expect(explainEngine.validateTopK([
      { feature: 'cpu', contribution: 0.5 },
      { feature: 'cpu', contribution: 0.3 },
    ]).ok).toBe(false);
  });

  it('合法 Top-N 被归一化且 checksum 稳定', () => {
    const topk = [
      { feature: 'cpu', contribution: 0.45 },
      { feature: 'mem', contribution: 0.22 },
      { feature: 'disk', contribution: -0.12 },
    ];
    const validated = explainEngine.validateTopK(topk);
    expect(validated.ok).toBe(true);
    expect(validated.normalized[0].direction).toBe('up');
    expect(validated.normalized[2].direction).toBe('down');
    const checksum1 = explainEngine.computeExplainChecksum({
      algoCode: 'MODEL-S-05',
      method: 'shap',
      topk: validated.normalized,
      sampleRef: 'online-123',
    });
    const checksum2 = explainEngine.computeExplainChecksum({
      algoCode: 'MODEL-S-05',
      method: 'shap',
      topk: validated.normalized,
      sampleRef: 'online-123',
    });
    expect(checksum1).toBe(checksum2);
    expect(checksum1).toMatch(/^[a-f0-9]{64}$/);
  });

  it('一级风险要求归因', () => {
    expect(explainEngine.requiresExplainForLevel(1)).toBe(true);
    expect(explainEngine.requiresExplainForLevel(2)).toBe(false);
    expect(explainEngine.requiresExplainForLevel(3)).toBe(false);
  });
});
