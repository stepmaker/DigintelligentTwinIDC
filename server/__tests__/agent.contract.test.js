/**
 * 智能体模块 L2 单元与口径守护（方案 V1.1 §13.1.1 / §13.1.2）
 *
 * 覆盖三类可立即验证的约定：
 *   1. 指标码与 insufficient 语义（复用 server/ops/engines/evaluation.js，防止改名漂移）；
 *   2. 风险等级数值口径与前端常量一致性（防止页面回流到“低/中/高”文本口径）；
 *   3. P0 交付物：口径字典（server/agent/caliber.js）、契约校验器（server/agent/contract.js）
 *      与权限种子 016_seed_agent_permission.sql 的结构断言。
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { summarizeRca, evidenceResult } = require('../ops/engines/evaluation.js');
const caliber = require('../agent/caliber.js');
const { ERROR_CODE, validateEnvelope, assertEnvelope } = require('../agent/contract.js');
const { evaluateDatasetGate, assertFreezable, verifyFrozen } = require('../agent/dataset-gate.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const readText = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

describe('指标码与 insufficient 语义（§3.3）', () => {
  it('RCA 指标码固定为 rca_top3_hit_rate，取值 0–1', () => {
    const result = summarizeRca([
      { hit: true, evidenceComplete: true },
      { hit: false, evidenceComplete: true },
    ]);
    expect(result.name).toBe('rca_top3_hit_rate');
    expect(result.metric).toBeCloseTo(0.5, 4);
    expect(result.metric).toBeLessThanOrEqual(1);
    expect(result.metric).toBeGreaterThanOrEqual(0);
  });

  it('无样本时返回 insufficient 语义：metric=null、sampleCount=0、pass=false', () => {
    const result = summarizeRca([]);
    expect(result.metric).toBeNull();
    expect(result.denominator).toBe(0);
    expect(result.pass).toBe(false);
  });

  it('证据完整率无样本时不得写成 0', () => {
    const result = evidenceResult([]);
    expect(result.name).toBe('evidence_complete_rate');
    expect(result.metric).toBeNull();
  });
});

describe('风险等级与执行模式口径（§3.1）', () => {
  const dataSource = () => readText('src/pages/Agent/data.ts');

  it('前端风险矩阵使用数值口径 1/2/3', () => {
    const source = dataSource();
    for (const level of [1, 2, 3]) {
      expect(source).toContain(`riskLevel: ${level}`);
    }
  });

  it('前端风险等级文案必须带数值，禁止裸“高/中/低”', () => {
    const source = dataSource();
    expect(source).toContain('低风险（3）');
    expect(source).toContain('中风险（2）');
    expect(source).toContain('高风险（1）');
    expect(source).not.toMatch(/level: '高风险',/);
  });

  it('执行模式映射覆盖算法侧与执行单侧两套枚举', () => {
    const source = dataSource();
    expect(source).toContain('simulate / assist');
    expect(source).toContain('suggest');
    expect(source).toContain('confirm');
  });
});

describe('平台词表守护（§3.7）', () => {
  it('ops_event 状态枚举包含方案定义的全部取值', () => {
    const sql = readText('server/ops/sql/013_i3_decision.sql');
    for (const status of ['describing', 'diagnosing', 'deciding', 'executing', 'verifying', 'escalated']) {
      expect(sql).toContain(status);
    }
  });

  it('ops_execution.mode 仅包含 suggest/confirm/auto', () => {
    const sql = readText('server/ops/sql/013_i3_decision.sql');
    expect(sql).toContain("mode VARCHAR(16) NOT NULL DEFAULT 'suggest'");
    expect(sql).toContain('suggest/confirm/auto');
  });
});

describe('口径字典（§3.1，P0-01 冻结）', () => {
  it('数值与 ops_* 字符串双向映射一致', () => {
    expect(caliber.toOpsRiskText(1)).toBe('high');
    expect(caliber.toOpsRiskText(2)).toBe('medium');
    expect(caliber.toOpsRiskText(3)).toBe('low');
    expect(caliber.toRiskLevel('medium')).toBe(2);
  });

  it('非法风险等级必须抛错，不得静默兜底', () => {
    expect(() => caliber.toOpsRiskText(4)).toThrow();
    expect(() => caliber.toRiskLevel('critical')).toThrow();
  });

  it('高风险禁止 auto，低风险禁止直接 confirm', () => {
    expect(caliber.canUseAlgoExecMode(1, 'auto')).toBe(false);
    expect(caliber.canUseAlgoExecMode(1, 'assist')).toBe(true);
    expect(caliber.canUseOpsExecMode(1, 'confirm')).toBe(false);
    expect(caliber.canUseOpsExecMode(3, 'confirm')).toBe(true);
    expect(caliber.canUseOpsExecMode(2, 'auto')).toBe(false);
  });
});

const validEnvelope = () => ({
  trace_id: 'TR-20261214-000001',
  event_no: 'EV-20261214-0001',
  agent: 'rca-explain',
  stage: 'diagnosing',
  risk_level: 2,
  claims: [
    { claim_id: 'c1', text: '上游核心交换机端口抖动', evidence_ids: ['E1'], confidence: 0.7 },
  ],
  evidence_refs: [{ evidence_id: 'E1', type: 'metric', ref_id: 'ops_metric:SW-CORE-01' }],
  degrade: null,
});

describe('Agent 交接契约（§3.4，P0-06）', () => {
  it('合法信封通过校验且不产生降级', () => {
    const result = validateEnvelope(validEnvelope(), { engineRiskLevel: 2 });
    expect(result.ok).toBe(true);
    expect(result.degrade).toBeNull();
  });

  it('缺少 evidence_ids 必须拒绝并置 degrade=contract_invalid', () => {
    const envelope = validEnvelope();
    envelope.claims[0].evidence_ids = [];
    const result = validateEnvelope(envelope);
    expect(result.ok).toBe(false);
    expect(result.degrade).toBe('contract_invalid');
    expect(result.errors.map((item) => item.code)).toContain(ERROR_CODE.EMPTY_EVIDENCE);
    expect(result.httpCode).toBe('AGT-4220');
  });

  it('risk_level 不在 1/2/3 范围内必须拒绝', () => {
    const envelope = validEnvelope();
    envelope.risk_level = 4;
    expect(validateEnvelope(envelope).errors.map((item) => item.code)).toContain(
      ERROR_CODE.INVALID_RISK,
    );
  });

  it('引用不存在的 evidence_id 必须拒绝', () => {
    const envelope = validEnvelope();
    envelope.claims[0].evidence_ids = ['E404'];
    const result = validateEnvelope(envelope);
    expect(result.ok).toBe(false);
    expect(result.errors.map((item) => item.code)).toContain(ERROR_CODE.UNKNOWN_EVIDENCE);
  });

  it('rag 证据缺少 knowledge_id 必须拒绝', () => {
    const envelope = validEnvelope();
    envelope.evidence_refs = [{ evidence_id: 'E1', type: 'rag', ref_id: 'KB-1' }];
    const result = validateEnvelope(envelope);
    expect(result.errors.map((item) => item.code)).toContain(ERROR_CODE.MISSING_FIELD);
  });

  it('risk_level 高于引擎给定值视为弱化风险，必须拒绝', () => {
    const envelope = validEnvelope();
    envelope.risk_level = 3;
    const result = validateEnvelope(envelope, { engineRiskLevel: 1 });
    expect(result.ok).toBe(false);
    expect(result.errors.map((item) => item.code)).toContain(ERROR_CODE.RISK_WEAKENED);
  });

  it('非法 stage 与非法 degrade 均拒绝', () => {
    const badStage = validEnvelope();
    badStage.stage = 'thinking';
    expect(validateEnvelope(badStage).errors.map((item) => item.code)).toContain(
      ERROR_CODE.INVALID_STAGE,
    );

    const badDegrade = validEnvelope();
    badDegrade.degrade = 'give_up';
    expect(validateEnvelope(badDegrade).errors.map((item) => item.code)).toContain(
      ERROR_CODE.INVALID_DEGRADE,
    );
  });

  it('assertEnvelope 失败时抛出 AGT-4220 且带明细', () => {
    const envelope = validEnvelope();
    envelope.claims = [];
    try {
      assertEnvelope(envelope);
      throw new Error('预期应抛出异常');
    } catch (error) {
      expect(error.code).toBe('AGT-4220');
      expect(Array.isArray(error.details)).toBe(true);
    }
  });
});

describe('权限种子（P0-05）', () => {
  const seed = () => readText('server/governance/sql/016_seed_agent_permission.sql');

  it('写入 6 个 agent 权限点', () => {
    const sql = seed();
    for (const code of [
      'agent:read',
      'agent:write',
      'agent:train:learn',
      'agent:train:author',
      'agent:train:review',
      'agent:train:admin',
    ]) {
      expect(sql).toContain(`'${code}'`);
    }
  });

  it('四类角色均建立授权关系，且可重复执行', () => {
    const sql = seed();
    for (const role of ['admin', 'engineer', 'operator', 'viewer']) {
      expect(sql).toContain(`r.role_code = '${role}'`);
    }
    expect(sql).toContain('INSERT IGNORE INTO dg_sys_permission');
    expect(sql).toContain('INSERT IGNORE INTO dg_sys_role_perm');
  });

  it('engineer 不含实训管理，operator/viewer 只读加学习', () => {
    const sql = seed();
    expect(sql).not.toMatch(/'agent:train:admin'[^;]*engineer/);
    expect(sql).toContain(`p.perm_code IN ('agent:read', 'agent:train:learn')`);
  });
});

describe('评估集冻结门禁（P0-04）', () => {
  const emptyDataset = () => ({
    dataset_code: 'DS-S-03',
    scene_code: 'S-03',
    required_positive: 20,
    required_negative: 80,
    positive_count: 0,
    negative_count: 0,
    status: 'draft',
    checksum: null,
    label_definition: '以已闭环故障工单复盘确认的根因 CI 与原因编码为准',
  });

  it('样本为空时判定 insufficient，并给出缺口明细', () => {
    const result = evaluateDatasetGate(emptyDataset());
    expect(result.ok).toBe(false);
    expect(result.status).toBe('insufficient');
    expect(result.reasons.join('')).toContain('正样本不足：0/20');
    expect(result.reasons.join('')).toContain('负样本不足：0/80');
  });

  it('样本达标时判定 ready', () => {
    const row = { ...emptyDataset(), positive_count: 20, negative_count: 80 };
    expect(evaluateDatasetGate(row).ok).toBe(true);
  });

  it('assertFreezable 在样本不足时抛出 DATASET_INSUFFICIENT', () => {
    try {
      assertFreezable(emptyDataset());
      throw new Error('预期应抛出异常');
    } catch (error) {
      expect(error.code).toBe('DATASET_INSUFFICIENT');
      expect(Array.isArray(error.details.reasons)).toBe(true);
    }
  });

  it('frozen 状态必须带 checksum 且样本达标', () => {
    const noChecksum = { ...emptyDataset(), status: 'frozen', positive_count: 20, negative_count: 80 };
    expect(verifyFrozen(noChecksum).ok).toBe(false);
    expect(verifyFrozen(noChecksum).errors.join('')).toContain('checksum');

    const healthy = { ...noChecksum, checksum: 'sha256:abc' };
    expect(verifyFrozen(healthy).ok).toBe(true);

    const emptyFrozen = { ...emptyDataset(), status: 'frozen', checksum: 'sha256:abc' };
    expect(verifyFrozen(emptyFrozen).ok).toBe(false);
  });
});
