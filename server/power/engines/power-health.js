/**
 * 电源健康度（方案 7.5）
 *
 * health = 100 − Σ扣分；输出必须带扣分项与证据，页面不展示无依据分数。
 */
const { query, round } = require('../common');
const { getPowerConfig } = require('../config');

async function computePowerHealth({ assetId, assetIds } = {}) {
  let filter = '';
  let params = [];
  if (assetId) {
    filter = ' AND asset_id = ?';
    params = [String(assetId)];
  } else if (Array.isArray(assetIds)) {
    if (assetIds.length === 0) {
      filter = ' AND 1 = 0';
    } else {
      filter = ` AND asset_id IN (${assetIds.map(() => '?').join(', ')})`;
      params = assetIds.map(String);
    }
  }

  const [alertRows, batteryRows, loadRows, qualityRows, sampleRows] =
    await Promise.all([
      query(
        `SELECT level, COUNT(*) AS cnt
           FROM ops_alert
          WHERE deleted = 0 AND status IN (0, 1) AND domain_code = 'power'${filter}
          GROUP BY level`,
        params,
      ),
      query(
        `SELECT MIN(health_score) AS min_soh
           FROM ops_donghuan_battery
          WHERE deleted = 0${filter}`,
        params,
      ),
      query(
        `SELECT MAX(CASE
                      WHEN rated_current > 0 AND current_value IS NOT NULL
                        THEN current_value / rated_current * 100
                      ELSE load_rate
                    END) AS max_load_rate
           FROM ops_donghuan_power
          WHERE deleted = 0${filter}`,
        params,
      ),
      query(
        `SELECT SUM(quality = 0) AS bad, COUNT(*) AS total
           FROM ops_metric_latest
          WHERE metric_code LIKE 'pw\\_%'${filter}`,
        params,
      ),
      query(
        `SELECT MAX(collect_time) AS sample_time
           FROM ops_metric_latest
          WHERE metric_code LIKE 'pw\\_%'${filter}`,
        params,
      ),
    ]);

  const alerts = alertRows.reduce(
    (acc, row) => ({ ...acc, [row.level]: Number(row.cnt) }),
    {},
  );
  const critical = Number(alerts.critical || 0);
  const major = Number(alerts.major || 0);
  const minSoh = Number(batteryRows[0]?.min_soh);
  const maxLoadRate = Number(loadRows[0]?.max_load_rate);
  const total = Number(qualityRows[0]?.total || 0);
  const bad = Number(qualityRows[0]?.bad || 0);

  const deductions = [];
  if (critical > 0) {
    const points = Math.min(50, critical * 25);
    deductions.push({
      reason: `严重告警 ${critical} 条`,
      points,
      evidence: 'ops_alert.level=critical',
    });
  }
  if (major > 0) {
    const points = Math.min(30, major * 10);
    deductions.push({
      reason: `重要告警 ${major} 条`,
      points,
      evidence: 'ops_alert.level=major',
    });
  }
  if (Number.isFinite(minSoh) && minSoh < 80) {
    deductions.push({
      reason: '电池健康度低于 80',
      points: 15,
      evidence: `最低 SOH ${round(minSoh, 1)}`,
    });
  }
  if (Number.isFinite(maxLoadRate) && maxLoadRate > 90) {
    deductions.push({
      reason: '存在负载率超过 90% 的回路',
      points: 10,
      evidence: `最高负载率 ${round(maxLoadRate, 1)}%`,
    });
  }
  if (Number.isFinite(maxLoadRate) && maxLoadRate > 70) {
    deductions.push({
      reason: '容量裕度低于 10%',
      points: 15,
      evidence: `按安全系数 0.8 估算，最高负载率 ${round(maxLoadRate, 1)}%`,
    });
  }
  if (total > 0 && bad / total > 0.05) {
    deductions.push({
      reason: '电源坏值比例超过 5%',
      points: 10,
      evidence: `坏值 ${bad}/${total}`,
    });
  }
  if (total === 0) {
    deductions.push({
      reason: '无电源指标数据',
      points: 10,
      evidence: 'ops_metric_latest 无 pw_* 记录',
    });
  }

  const score = Math.max(
    0,
    100 - deductions.reduce((sum, item) => sum + item.points, 0),
  );

  return {
    assetId: assetId || null,
    score,
    version: getPowerConfig().healthVersion,
    deductions,
    sampleTime: sampleRows[0]?.sample_time || null,
  };
}

module.exports = { computePowerHealth };
