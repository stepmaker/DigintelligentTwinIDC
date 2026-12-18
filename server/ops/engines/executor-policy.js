/**
 * I3 执行器策略：全局 dry-run 默认 + 动作白名单。
 * 单独成文件，避免 facts 与 executor 互相依赖。
 */
const ACTION_BY_SCENE = {
  'S-07': 'disk_cleanup',
  'S-08': 'port_isolate',
  'S-09': 'service_restart',
};

function requiredActionFor(sceneCode, event = {}) {
  if (event.eventType === 'disk_full' || event.eventType === 'resource_exhausted' && event.symptom === 'disk_usage_high') {
    return 'disk_cleanup';
  }
  if (event.eventType === 'port_error') return 'port_isolate';
  return ACTION_BY_SCENE[sceneCode] || 'service_restart';
}

/**
 * 解析执行策略。
 * @returns {{mode:string,dryRun:boolean,allowed:boolean,action:string,reason:string|null}}
 */
function resolvePolicy({ action, config }) {
  const executor = config?.executor || {};
  if (executor.mode !== 'live') {
    return {
      mode: 'dry-run',
      dryRun: true,
      allowed: true,
      action,
      reason: null,
    };
  }
  const whitelist = Array.isArray(executor.whitelist) ? executor.whitelist : [];
  if (!whitelist.includes(action)) {
    return {
      mode: 'live',
      dryRun: false,
      allowed: false,
      action,
      reason: `动作 ${action} 未在执行器白名单中`,
    };
  }
  return { mode: 'live', dryRun: false, allowed: true, action, reason: null };
}

module.exports = { ACTION_BY_SCENE, requiredActionFor, resolvePolicy };
