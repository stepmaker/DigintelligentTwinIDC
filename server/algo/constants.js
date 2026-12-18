/**
 * 算法治理枚举与常量（前后端共用的口径来源）
 *
 * 说明：后端只做取值校验与状态判断，中文展示由前端字典负责。
 */

const ALGO_KINDS = ['rule', 'ml', 'external'];

/** 风险等级：1 高 / 2 中 / 3 低 */
const RISK_LEVELS = [1, 2, 3];

/** 执行模式：仿真推演 / 辅助建议 / 影子 / 自动决策 */
const EXEC_MODES = ['simulate', 'assist', 'shadow', 'auto'];

/** 执行模式强弱排序，用于判定是否越级 */
const EXEC_MODE_RANK = { simulate: 0, assist: 1, shadow: 2, auto: 3 };

/** 风险等级允许的最高执行模式（方案 5.6） */
const EXEC_MODE_CEILING = { 1: 'assist', 2: 'shadow', 3: 'auto' };

/** 生命周期状态机状态集合 */
const LIFECYCLE_STATUS = [
  'draft',
  'developing',
  'gated',
  'approved',
  'published',
  'deprecated',
  'retired',
];

/** 生命周期允许流转（方案 5.2），仅允许表内边 */
const LIFECYCLE_TRANSITIONS = {
  draft: ['developing'],
  developing: ['gated'],
  gated: ['approved', 'developing'],
  approved: ['published'],
  published: ['deprecated', 'retired'],
  deprecated: ['retired'],
  retired: [],
};

/** 七类门禁 */
const GATE_TYPES = [
  'unit',
  'offline',
  'robust',
  'simulate',
  'perf',
  'compliance',
  'explain',
];

/** 门禁判定结果：样本不足不等于通过 */
const GATE_RESULTS = ['pass', 'blocked', 'insufficient'];

/** 门禁比较符 */
const GATE_OPERATORS = ['>=', '<=', '==', 'exists'];

/** 发布通道 */
const RELEASE_CHANNELS = ['shadow', 'canary', 'active', 'rolled_back', 'retired'];

/** 影子对比状态 */
const SHADOW_STATUS = ['ok', 'watch', 'drift', 'insufficient'];

/** 数据集划分角色 */
const SPLIT_ROLES = ['train', 'valid', 'test'];

/** 演示数据编码前缀（与平台既有 demo 隔离口径一致） */
const DEMO_PREFIXES = ['demo_', 'demo-'];

module.exports = {
  ALGO_KINDS,
  RISK_LEVELS,
  EXEC_MODES,
  EXEC_MODE_RANK,
  EXEC_MODE_CEILING,
  LIFECYCLE_STATUS,
  LIFECYCLE_TRANSITIONS,
  GATE_TYPES,
  GATE_RESULTS,
  GATE_OPERATORS,
  RELEASE_CHANNELS,
  SHADOW_STATUS,
  SPLIT_ROLES,
  DEMO_PREFIXES,
};
