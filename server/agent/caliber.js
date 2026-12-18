/**
 * 智能体模块口径字典（方案 V1.1 §3.1 / §3.7，P0-01 冻结产物）
 *
 * 唯一权威来源：风险等级数值 1 高 / 2 中 / 3 低。
 * 任何模块需要“低/中/高”或 “high/medium/low”时，只能经本文件转换，
 * 禁止在业务代码里各写一套映射。
 */

/** 风险等级（与 algo_asset / tech_asset 一致） */
const RISK_LEVEL = Object.freeze({ HIGH: 1, MEDIUM: 2, LOW: 3 });

/** 数值 → ops_* 表的字符串口径（历史字段） */
const RISK_TEXT = Object.freeze({ 1: 'high', 2: 'medium', 3: 'low' });

/** 数值 → 中文标签 */
const RISK_LABEL = Object.freeze({ 1: '高风险', 2: '中风险', 3: '低风险' });

/** 算法资产执行模式（algo_asset.exec_mode） */
const ALGO_EXEC_MODES = Object.freeze(['simulate', 'assist', 'shadow', 'auto']);

/** 运维执行单模式（ops_execution.mode） */
const OPS_EXEC_MODES = Object.freeze(['suggest', 'confirm', 'auto']);

/** 按风险等级允许的最高算法执行模式（§3.2） */
const MAX_ALGO_EXEC_MODE = Object.freeze({
  1: Object.freeze(['simulate', 'assist']),
  2: Object.freeze(['assist', 'shadow']),
  3: Object.freeze(['auto', 'assist', 'shadow', 'simulate']),
});

/** 按风险等级允许的最高执行单模式（§3.2） */
const MAX_OPS_EXEC_MODE = Object.freeze({ 1: 'suggest', 2: 'suggest', 3: 'confirm' });

/** 事件状态机（ops_event.status，§2.4） */
const EVENT_STAGES = Object.freeze([
  'open',
  'describing',
  'diagnosing',
  'deciding',
  'executing',
  'verifying',
  'closed',
  'failed',
  'escalated',
]);

/** 告警等级（ops_alert.level，§3.7） */
const ALERT_LEVELS = Object.freeze(['critical', 'major', 'warning', 'info']);

/** 证据类型（ops_event_evidence.evidence_type，含扩展词表 rag/llm） */
const EVIDENCE_TYPES = Object.freeze(['metric', 'log', 'trace', 'change', 'ticket', 'event', 'rag', 'llm']);

/** 知识类型与状态（ops_knowledge） */
const KNOWLEDGE_TYPES = Object.freeze(['sop', 'case', 'fault_tree', 'config', 'manual']);
const KNOWLEDGE_STATUS = Object.freeze(['draft', 'published', 'archived']);

/** 降级原因（返回体 degrade 字段，§4.4） */
const DEGRADES = Object.freeze([
  'rule_fallback',
  'evidence_gap',
  'contract_invalid',
  'tool_partial',
  'no_answer',
]);

const isRiskLevel = (value) => RISK_LEVEL.HIGH <= value && value <= RISK_LEVEL.LOW;

/** 数值 → ops_* 字符串；非法值抛错，禁止静默兜底 */
function toOpsRiskText(level) {
  if (!isRiskLevel(level)) {
    throw new Error(`非法风险等级：${level}（仅允许 1 高 / 2 中 / 3 低）`);
  }
  return RISK_TEXT[level];
}

/** ops_* 字符串 → 数值 */
function toRiskLevel(text) {
  const matched = Object.keys(RISK_TEXT).find((key) => RISK_TEXT[key] === text);
  if (!matched) {
    throw new Error(`非法风险等级文本：${text}`);
  }
  return Number(matched);
}

/** 该风险等级下，算法侧是否允许此执行模式 */
function canUseAlgoExecMode(riskLevel, mode) {
  if (!isRiskLevel(riskLevel)) return false;
  return MAX_ALGO_EXEC_MODE[riskLevel].includes(mode);
}

/** 该风险等级下，执行单是否允许此模式 */
function canUseOpsExecMode(riskLevel, mode) {
  if (!isRiskLevel(riskLevel)) return false;
  const order = OPS_EXEC_MODES.indexOf(mode);
  const max = OPS_EXEC_MODES.indexOf(MAX_OPS_EXEC_MODE[riskLevel]);
  return order >= 0 && order <= max;
}

module.exports = {
  RISK_LEVEL,
  RISK_TEXT,
  RISK_LABEL,
  ALGO_EXEC_MODES,
  OPS_EXEC_MODES,
  MAX_ALGO_EXEC_MODE,
  MAX_OPS_EXEC_MODE,
  EVENT_STAGES,
  ALERT_LEVELS,
  EVIDENCE_TYPES,
  KNOWLEDGE_TYPES,
  KNOWLEDGE_STATUS,
  DEGRADES,
  isRiskLevel,
  toOpsRiskText,
  toRiskLevel,
  canUseAlgoExecMode,
  canUseOpsExecMode,
};
