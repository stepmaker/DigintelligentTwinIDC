/**
 * 电源管理模块配置（只读环境变量，禁止硬编码）
 */
function toBool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function toPositiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function getPowerConfig(env = process.env) {
  return {
    enabled: toBool(env.POWER_ENABLED, true),
    controlEnabled: toBool(env.POWER_CONTROL_ENABLED, false),
    healthVersion: env.POWER_HEALTH_VERSION || 'pw-health-v1',
    safetyFactor: toPositiveNumber(env.POWER_PUE_SAFETY_FACTOR, 0.8),
    // 数据陈旧阈值：秒；派生指标与数据质量规则共用
    staleSec: toPositiveNumber(env.POWER_STALE_SEC, 120),
    // 控制执行前影响面门禁：受影响设备数超过该值禁止直接执行（方案 8.3-7）
    controlImpactLimit: toPositiveNumber(env.POWER_CONTROL_IMPACT_LIMIT, 50),
  };
}

module.exports = { getPowerConfig };
