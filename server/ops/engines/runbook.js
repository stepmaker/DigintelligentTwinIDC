/**
 * I3 Runbook DSL：校验、解析、执行计划生成与模板渲染。
 *
 * 原则：
 *   - 纯函数，不访问数据库；
 *   - 动作必须在白名单内，失败分支必须可解释；
 *   - 步骤幂等键支持 {{eventNo}} 等占位符替换。
 */
const ACTIONS = [
  'check_preconditions',
  'collect_diagnostics',
  'service_restart',
  'verify_health',
  'escalate_and_isolate',
  'disk_cleanup',
  'port_isolate',
  'notify',
  'create_ticket',
];
const MUTATING_ACTIONS = [
  'service_restart',
  'disk_cleanup',
  'port_isolate',
  'escalate_and_isolate',
  'notify',
  'create_ticket',
];
const ON_FAIL = ['abort', 'continue', 'rollback', 'takeover'];
const MODES = ['suggest', 'confirm', 'auto'];
const RISK_LEVELS = ['low', 'medium', 'high', 'critical'];

function normalizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps
    .map((step, index) => ({
      order: index + 1,
      id: String(step.id || '').trim(),
      name: String(step.name || step.id || '').trim(),
      action: String(step.action || '').trim(),
      params: step.params && typeof step.params === 'object' ? step.params : {},
      timeout: Number(step.timeout) > 0 ? Number(step.timeout) : 60,
      onFail: ON_FAIL.includes(step.on_fail) ? step.on_fail : 'abort',
      idempotency: step.idempotency ? String(step.idempotency) : null,
    }))
    .sort((a, b) => a.order - b.order);
}

/** 校验 Runbook DSL，返回错误列表（不抛异常，便于预览接口一次性返回全部问题） */
function validateRunbook(definition = {}) {
  const errors = [];
  const code = String(definition.code || '').trim();
  if (!/^[A-Za-z0-9_.-]{3,64}$/.test(code)) errors.push('code 格式非法（3-64 位字母数字/._-）');
  if (!String(definition.name || '').trim()) errors.push('name 必填');
  if (!/^S-\d{2}$/.test(String(definition.scene || definition.sceneCode || ''))) {
    errors.push('scene 必须形如 S-09');
  }
  const risk = String(definition.risk || definition.riskLevel || 'medium').toLowerCase();
  if (!RISK_LEVELS.includes(risk)) errors.push(`risk 仅支持 ${RISK_LEVELS.join('/')}`);
  const modes = Array.isArray(definition.modes) ? definition.modes : [];
  if (modes.length === 0) errors.push('modes 不能为空');
  for (const mode of modes) {
    if (!MODES.includes(mode)) errors.push(`mode 非法: ${mode}`);
  }
  const steps = normalizeSteps(definition.steps);
  if (steps.length === 0) errors.push('steps 不能为空');
  const ids = new Set();
  const actions = new Set();
  for (const step of steps) {
    if (!/^[A-Za-z0-9_.-]{2,32}$/.test(step.id)) errors.push(`步骤 id 非法: ${step.id || '(空)'}`);
    if (ids.has(step.id)) errors.push(`步骤 id 重复: ${step.id}`);
    ids.add(step.id);
    if (!ACTIONS.includes(step.action)) errors.push(`步骤 ${step.id} 的 action 不在白名单: ${step.action}`);
    actions.add(step.action);
    if (!(step.timeout > 0)) errors.push(`步骤 ${step.id} 的 timeout 必须为正数`);
  }
  if (!actions.has('check_preconditions')) errors.push('必须包含 check_preconditions 准入步骤');
  if (!actions.has('verify_health')) errors.push('必须包含 verify_health 验证步骤');
  for (const step of steps) {
    if (step.onFail === 'rollback' && !actions.has('escalate_and_isolate')) {
      errors.push(`步骤 ${step.id} 声明 rollback，但缺少 escalate_and_isolate 回退步骤`);
    }
  }
  return { valid: errors.length === 0, errors };
}

/** 渲染 {{var}} 模板，未提供的变量保留原样 */
function renderTemplate(value, context = {}) {
  if (typeof value === 'string') {
    return value.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (match, key) => {
      const resolved = key.split('.').reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), context);
      return resolved === undefined || resolved === null ? match : String(resolved);
    });
  }
  if (Array.isArray(value)) return value.map((item) => renderTemplate(item, context));
  if (value && typeof value === 'object') {
    const result = {};
    for (const [key, item] of Object.entries(value)) result[key] = renderTemplate(item, context);
    return result;
  }
  return value;
}

/** 生成可执行计划：模板渲染 + 参数补全 */
function buildPlan(runbook, context = {}) {
  const steps = normalizeSteps(runbook.steps || []);
  return steps.map((step) => ({
    ...step,
    params: renderTemplate(step.params || {}, context),
    idempotency: step.idempotency ? renderTemplate(step.idempotency, context) : null,
  }));
}

function isMutating(action) {
  return MUTATING_ACTIONS.includes(action);
}

module.exports = {
  ACTIONS,
  MUTATING_ACTIONS,
  ON_FAIL,
  MODES,
  RISK_LEVELS,
  normalizeSteps,
  validateRunbook,
  renderTemplate,
  buildPlan,
  isMutating,
};
