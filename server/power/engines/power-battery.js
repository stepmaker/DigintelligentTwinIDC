/**
 * 电池健康与寿命预测（电源模块版本）
 *
 * 口径与动环页保持一致：
 *   health = 容量 60% + 循环 20% + 役龄 20% - 内阻惩罚
 *   remainingDays = 设计寿命 × health% - 已服役天数
 * 结果必须带算法版本与扣分明细，便于页面解释。
 */
const { ensure, formatNow, toNumber, clamp, parseJson } = require('../common');

const SOH_VERSION = 'pw-soh-v1';

function parseDateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function predictBattery(input, now = new Date()) {
  const installTimeRaw = parseDateOnly(input.installTime);
  const hasSample =
    Boolean(installTimeRaw) ||
    (input.cycleCount !== undefined &&
      input.cycleCount !== null &&
      input.cycleCount !== '') ||
    (input.capacityRate !== undefined &&
      input.capacityRate !== null &&
      input.capacityRate !== '') ||
    (input.internalResistance !== undefined &&
      input.internalResistance !== null &&
      input.internalResistance !== '');
  // P2-A1：无样本时返回 insufficient，不填默认寿命/健康分冒充预测
  if (!hasSample) {
    return {
      installTime: installTimeRaw,
      designLifeYears: input.designLifeYears ?? null,
      cycleCount: null,
      capacityRate: null,
      internalResistance: null,
      healthScore: null,
      remainingDays: null,
      status: 'insufficient',
      predictTime: formatNow(now),
      sohVersion: SOH_VERSION,
      sohDetail: {
        reason: '缺少投运日期/循环次数/容量保持率/内阻样本，未做寿命预测',
      },
    };
  }

  const designLifeYears = Number(input.designLifeYears ?? 5);
  ensure(designLifeYears > 0 && designLifeYears <= 20, 'designLifeYears 取值 0~20');
  const cycleCount = Number(input.cycleCount ?? 0);
  ensure(Number.isInteger(cycleCount) && cycleCount >= 0, 'cycleCount 需为非负整数');
  const capacityRate =
    input.capacityRate === undefined || input.capacityRate === null
      ? 100
      : Number(input.capacityRate);
  ensure(
    Number.isFinite(capacityRate) && capacityRate >= 0 && capacityRate <= 100,
    'capacityRate 取值 0~100',
  );
  const internalResistance =
    input.internalResistance === undefined || input.internalResistance === null
      ? null
      : Number(input.internalResistance);
  if (internalResistance !== null) {
    ensure(
      Number.isFinite(internalResistance) && internalResistance >= 0,
      'internalResistance 需为非负数',
    );
  }

  const installTime = parseDateOnly(input.installTime);
  const designDays = Math.max(365, Math.round(designLifeYears * 365));
  let ageDays = 0;
  if (installTime) {
    const installed = new Date(`${installTime}T00:00:00`);
    if (!Number.isNaN(installed.getTime())) {
      ageDays = Math.max(
        0,
        Math.floor((now.getTime() - installed.getTime()) / 86400000),
      );
    }
  }

  const capacityScore = clamp(capacityRate, 0, 100);
  const cycleScore = clamp(100 * (1 - cycleCount / designDays), 0, 100);
  const ageScore = clamp(100 * (1 - ageDays / designDays), 0, 100);
  let resistancePenalty = 0;
  if (internalResistance !== null) {
    if (internalResistance >= 80) resistancePenalty = 10;
    else if (internalResistance >= 50) resistancePenalty = 5;
  }
  const healthScore = Math.max(
    0,
    Math.round(
      capacityScore * 0.6 +
        cycleScore * 0.2 +
        ageScore * 0.2 -
        resistancePenalty,
    ),
  );
  const remainingDays = Math.max(
    0,
    Math.round((designDays * healthScore) / 100) - ageDays,
  );
  const status =
    healthScore >= 80 ? 'normal' : healthScore >= 60 ? 'warning' : 'critical';

  return {
    installTime,
    designLifeYears,
    cycleCount,
    capacityRate,
    internalResistance,
    healthScore,
    remainingDays,
    status,
    predictTime: formatNow(now),
    sohVersion: SOH_VERSION,
    sohDetail: {
      capacityScore,
      cycleScore,
      ageScore,
      resistancePenalty,
      ageDays,
      designDays,
    },
  };
}

function mapBattery(row) {
  return {
    id: row.id,
    assetId: row.asset_id,
    assetName: row.asset_name || null,
    batteryCode: row.battery_code,
    batteryName: row.battery_name,
    installTime: row.install_time instanceof Date
      ? row.install_time.toISOString().slice(0, 10)
      : row.install_time,
    designLifeYears: toNumber(row.design_life_years),
    cycleCount: row.cycle_count,
    capacityRate: toNumber(row.capacity_rate),
    internalResistance: toNumber(row.internal_resistance),
    healthScore: toNumber(row.health_score),
    remainingDays: row.remaining_days,
    predictTime: row.predict_time instanceof Date
      ? formatNow(row.predict_time)
      : row.predict_time,
    sohVersion: row.soh_version || null,
    sohDetail: parseJson(row.soh_detail_json),
    status: row.status,
    updateTime: row.update_time instanceof Date
      ? formatNow(row.update_time)
      : row.update_time,
  };
}

module.exports = { predictBattery, mapBattery, SOH_VERSION };
