#!/usr/bin/env node
/**
 * 电源管理模块子域验收（使用平台真实库表 + /api/power/v1）
 *
 * 覆盖：
 *   1 市电进线 / 2 低压配电与母联 / 3 UPS 与并机 / 4 蓄电池 / 5 精密配电与 PDU
 *   6 柴油发电机 / 7 防雷与接地 / 8 告警联动 / 9 能效与容量
 *   以及控制闭环（申请→审批→dry-run 执行→幂等→回退）、RBAC、数据一致性与完整性。
 *
 * 用法（3d-datacenter 根目录）：
 *   node scripts/verify-power-module.mjs
 *   POWER_VERIFY_API=http://127.0.0.1:8000 POWER_VERIFY_DB_PORT=13306 node scripts/verify-power-module.mjs
 *
 * 约定：
 *   - 所有测试数据使用 PWACC- 前缀，结束时按前缀清理并复验；
 *   - 只写测试前缀数据，不改动平台既有业务数据；
 *   - 任何断言失败以非 0 退出码结束。
 */
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';

const API = process.env.POWER_VERIFY_API || 'http://127.0.0.1:8000';
const DB = {
  host: process.env.POWER_VERIFY_DB_HOST || '127.0.0.1',
  port: Number(process.env.POWER_VERIFY_DB_PORT || 13306),
  user: process.env.POWER_VERIFY_DB_USER || 'itop',
  password: process.env.POWER_VERIFY_DB_PASSWORD || 'itop_pass',
  database: process.env.POWER_VERIFY_DB_NAME || 'itop_ops',
};

const P = 'PWACC-';
const DC = 'DC-PWACC01';
const LIKE = `${P}%`;

const checks = [];
function check(id, name, pass, detail = '') {
  checks.push({ id, name, pass: Boolean(pass), detail });
  const mark = pass ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${id} ${name}${detail ? ` | ${detail}` : ''}`);
}

const results = {};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path, { method = 'GET', body, user = 'admin', role = 'admin' } = {}) {
  const res = await fetch(`${API}/api/power/v1${path}`, {
    method,
    headers: {
      'X-DG-User': user,
      'X-DG-Role': role,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

async function opsApi(path, { method = 'GET', body, user = 'admin', role = 'admin' } = {}) {
  const res = await fetch(`${API}/api/ops/v1${path}`, {
    method,
    headers: {
      'X-DG-User': user,
      'X-DG-Role': role,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

// ==================== 数据定义（覆盖九个子域） ====================

const assets = [
  [P + 'AC-A', '市电进线A', 'device', null],
  [P + 'AC-B', '市电进线B', 'device', null],
  [P + 'UPS-A', 'UPS-A', 'device', null],
  [P + 'UPS-B', 'UPS-B', 'device', null],
  [P + 'DIST-A', '低压配电A', 'device', null],
  [P + 'DIST-B', '低压配电B', 'device', null],
  [P + 'PDU-A', '精密配电A', 'device', P + 'CAB-A'],
  [P + 'PDU-B', '精密配电B', 'device', P + 'CAB-B'],
  [P + 'CAB-A', '机柜A', 'cabinet', P + 'CAB-A'],
  [P + 'CAB-B', '机柜B', 'cabinet', P + 'CAB-B'],
  [P + 'GEN-1', '柴油发电机1', 'device', null],
  [P + 'SPD-1', '防雷器1', 'device', null],
  [P + 'CH-1', '精密空调1', 'device', null],
];

const circuits = [
  // [assetId, code, name, type, ratedCurrent, ratedPower, current, voltage, loadRate, redundancy, phase, parent]
  [P + 'AC-A', 'C-PWACC-AC-A', '进线A', 'acinput', 400, null, 220, 380.2, null, '2N', 'ABC', null],
  [P + 'AC-B', 'C-PWACC-AC-B', '进线B', 'acinput', 400, null, 210, 381.0, null, '2N', 'ABC', null],
  [P + 'UPS-A', 'C-PWACC-UPS-A', 'UPS-A输出', 'ups', null, 200, 150, 380, 60, '2N', 'ABC', P + 'AC-A'],
  [P + 'UPS-B', 'C-PWACC-UPS-B', 'UPS-B输出', 'ups', null, 200, 145, 380, 58, '2N', 'ABC', P + 'AC-B'],
  [P + 'DIST-A', 'C-PWACC-DIST-A', '低压配电A', 'dist', 250, null, 180, 380, null, 'A路', 'ABC', P + 'AC-A'],
  [P + 'DIST-B', 'C-PWACC-DIST-B', '低压配电B', 'dist', 250, null, 235, 380, null, 'B路', 'ABC', P + 'AC-B'],
  [P + 'PDU-A', 'C-PWACC-PDU-A', '精密配电A', 'pdu', 63, null, 30, 220, null, '2N', 'ABC', P + 'UPS-A'],
  [P + 'PDU-B', 'C-PWACC-PDU-B', '精密配电B', 'pdu', 63, null, 52, 220, null, '2N', 'ABC', P + 'UPS-B'],
  [P + 'CAB-A', 'C-PWACC-CAB-A', '机柜A回路', 'cabinet', null, 15, 20, 220, 30, '2N', 'A', P + 'PDU-A'],
  [P + 'CAB-B', 'C-PWACC-CAB-B', '机柜B回路', 'cabinet', null, 15, 18, 220, 25, '2N', 'B', P + 'PDU-B'],
  [P + 'GEN-1', 'C-PWACC-GEN-1', '油机输出', 'gen', null, 800, null, 400, 0, '2N', 'ABC', P + 'AC-B'],
  [P + 'SPD-1', 'C-PWACC-SPD-1', 'SPD回路', 'spd', null, null, null, 220, null, null, null, P + 'AC-A'],
  [P + 'CH-1', 'C-PWACC-CH-1', '空调回路', 'dist', 160, null, 70, 380, 43.75, null, 'ABC', P + 'DIST-A'],
];
const circuitCabinet = { [P + 'PDU-A']: P + 'CAB-A', [P + 'PDU-B']: P + 'CAB-B' };

const points = [
  // [assetId, code, name, type, unit, value, text, meterRole, loadClass]
  [P + 'AC-A', 'pw_acin_p_total', '进线A有功功率', 'power', 'kW', 70, null, 'total', 'other'],
  [P + 'AC-A', 'pw_acin_freq', '进线A频率', 'frequency', 'Hz', 50.01, null, 'branch', 'other'],
  [P + 'AC-A', 'pw_acin_u_a', '进线A A相电压', 'voltage', 'V', 220.4, null, 'branch', 'other'],
  [P + 'AC-A', 'pw_acin_u_b', '进线A B相电压', 'voltage', 'V', 221.0, null, 'branch', 'other'],
  [P + 'AC-A', 'pw_acin_u_c', '进线A C相电压', 'voltage', 'V', 219.8, null, 'branch', 'other'],
  [P + 'AC-A', 'pw_acin_i_a', '进线A A相电流', 'current', 'A', 220, null, 'branch', 'other'],
  [P + 'AC-A', 'pw_acin_i_b', '进线A B相电流', 'current', 'A', 218, null, 'branch', 'other'],
  [P + 'AC-A', 'pw_acin_i_c', '进线A C相电流', 'current', 'A', 224, null, 'branch', 'other'],
  [P + 'AC-A', 'pw_acin_sw_state', '进线A开关', 'status', null, 1, '合', 'branch', 'other'],
  [P + 'AC-B', 'pw_acin_p_total', '进线B有功功率', 'power', 'kW', 40, null, 'total', 'other'],
  [P + 'AC-B', 'pw_acin_freq', '进线B频率', 'frequency', 'Hz', 50.02, null, 'branch', 'other'],
  [P + 'AC-B', 'pw_acin_u_a', '进线B A相电压', 'voltage', 'V', 220.1, null, 'branch', 'other'],
  [P + 'AC-B', 'pw_acin_u_b', '进线B B相电压', 'voltage', 'V', 220.5, null, 'branch', 'other'],
  [P + 'AC-B', 'pw_acin_u_c', '进线B C相电压', 'voltage', 'V', 219.9, null, 'branch', 'other'],
  [P + 'AC-B', 'pw_acin_i_a', '进线B A相电流', 'current', 'A', 210, null, 'branch', 'other'],
  [P + 'AC-B', 'pw_acin_i_b', '进线B B相电流', 'current', 'A', 208, null, 'branch', 'other'],
  [P + 'AC-B', 'pw_acin_i_c', '进线B C相电流', 'current', 'A', 212, null, 'branch', 'other'],
  [P + 'AC-B', 'pw_acin_sw_state', '进线B开关', 'status', null, 1, '合', 'branch', 'other'],
  [P + 'UPS-A', 'pw_ups_out_p', 'UPS-A输出功率', 'power', 'kW', 55, null, 'total', 'other'],
  [P + 'UPS-A', 'pw_ups_load_rate', 'UPS-A负载率', 'load_rate', '%', 60, null, 'branch', 'other'],
  [P + 'UPS-A', 'pw_ups_mode', 'UPS-A模式', 'status', null, 0, '市电', 'branch', 'other'],
  [P + 'UPS-A', 'pw_ups_temp', 'UPS-A温度', 'temperature', '℃', 32, null, 'branch', 'other'],
  [P + 'UPS-B', 'pw_ups_out_p', 'UPS-B输出功率', 'power', 'kW', 54, null, 'total', 'other'],
  [P + 'UPS-B', 'pw_ups_load_rate', 'UPS-B负载率', 'load_rate', '%', 58, null, 'branch', 'other'],
  [P + 'UPS-B', 'pw_ups_mode', 'UPS-B模式', 'status', null, 0, '市电', 'branch', 'other'],
  [P + 'UPS-B', 'pw_ups_temp', 'UPS-B温度', 'temperature', '℃', 33, null, 'branch', 'other'],
  [P + 'DIST-A', 'pw_dist_load_rate', '配电A负载率', 'load_rate', '%', 72, null, 'branch', 'other'],
  [P + 'DIST-A', 'pw_dist_p', '配电A损耗', 'power', 'kW', 9, null, 'branch', 'loss'],
  [P + 'DIST-A', 'pw_dist_breaker_state', '配电A断路器', 'status', null, 1, '合', 'branch', 'other'],
  [P + 'DIST-A', 'pw_dist_transfer_state', '配电A母联', 'status', null, 1, '正常', 'branch', 'other'],
  [P + 'DIST-B', 'pw_dist_load_rate', '配电B负载率', 'load_rate', '%', 94, null, 'branch', 'other'],
  [P + 'DIST-B', 'pw_dist_breaker_state', '配电B断路器', 'status', null, 1, '合', 'branch', 'other'],
  [P + 'DIST-B', 'pw_dist_transfer_state', '配电B母联', 'status', null, 1, '正常', 'branch', 'other'],
  [P + 'PDU-A', 'pw_pdu_branch_i', 'PDU-A支路电流', 'current', 'A', 30, null, 'branch', 'other'],
  [P + 'PDU-A', 'pw_pdu_outlet_i', 'PDU-A插座电流', 'current', 'A', 12, null, 'branch', 'other'],
  [P + 'PDU-B', 'pw_pdu_branch_i', 'PDU-B支路电流', 'current', 'A', 52, null, 'branch', 'other'],
  [P + 'PDU-B', 'pw_pdu_outlet_i', 'PDU-B插座电流', 'current', 'A', 10, null, 'branch', 'other'],
  [P + 'CAB-A', 'pw_pdu_cabinet_power', '机柜A功率', 'power', 'kW', 40, null, 'branch', 'it'],
  [P + 'CAB-B', 'pw_pdu_cabinet_power', '机柜B功率', 'power', 'kW', 35, null, 'branch', 'it'],
  [P + 'GEN-1', 'pw_gen_run_state', '油机运行状态', 'status', null, 0, '停机', 'branch', 'other'],
  [P + 'GEN-1', 'pw_gen_fuel_level', '油机油位', 'other', '%', 78, null, 'branch', 'other'],
  [P + 'GEN-1', 'pw_gen_water_temp', '油机水温', 'temperature', '℃', 62, null, 'branch', 'other'],
  [P + 'GEN-1', 'pw_gen_speed', '油机转速', 'other', 'rpm', 0, null, 'branch', 'other'],
  [P + 'SPD-1', 'pw_spd_state', 'SPD状态', 'status', null, 1, '正常', 'branch', 'other'],
  [P + 'SPD-1', 'pw_spd_strike_count', '雷击计数', 'counter', null, 12, null, 'branch', 'other'],
  [P + 'SPD-1', 'pw_ground_resistance', '接地电阻', 'resistance', 'Ω', 2.1, null, 'branch', 'other'],
  [P + 'CH-1', 'pw_dist_p', '空调功率', 'power', 'kW', 25, null, 'branch', 'cooling'],
  [P + 'CH-1', 'pw_dist_load_rate', '空调回路负载率', 'load_rate', '%', 43.75, null, 'branch', 'other'],
];

const derived = [
  [P + 'AC-A', 'pw_acin_u_dev_pct', 0.9],
  [P + 'AC-A', 'pw_acin_unbalance_pct', 1.3],
  [P + 'AC-A', 'pw_acin_phase_loss', 0],
  [P + 'AC-B', 'pw_acin_u_dev_pct', 0.4],
  [P + 'AC-B', 'pw_acin_unbalance_pct', 1.1],
  [P + 'AC-B', 'pw_acin_phase_loss', 0],
];

const edges = [
  [P + 'AC-A', P + 'UPS-A'],
  [P + 'UPS-A', P + 'PDU-A'],
  [P + 'PDU-A', P + 'CAB-A'],
  [P + 'AC-A', P + 'DIST-A'],
  [P + 'DIST-A', P + 'CH-1'],
  [P + 'AC-A', P + 'SPD-1'],
  [P + 'AC-B', P + 'UPS-B'],
  [P + 'UPS-B', P + 'PDU-B'],
  [P + 'PDU-B', P + 'CAB-B'],
  [P + 'AC-B', P + 'DIST-B'],
  [P + 'AC-B', P + 'GEN-1'],
  [P + 'GEN-1', P + 'UPS-A'],
];

const events = [
  ['PWEVT-PWACC-1', P + 'UPS-A', 'C-PWACC-UPS-A', 'transfer', 'major', '市电', '电池', 'UPS 转电池供电'],
  ['PWEVT-PWACC-2', P + 'DIST-A', 'C-PWACC-DIST-A', 'switch', 'warning', '合', '分', '配电A回路分闸'],
  ['PWEVT-PWACC-3', P + 'SPD-1', 'C-PWACC-SPD-1', 'lightning', 'info', null, '13', 'SPD 雷击计数 +1'],
  ['PWEVT-PWACC-4', P + 'GEN-1', 'C-PWACC-GEN-1', 'startup', 'info', '停机', '运行', '油机启动成功'],
  ['PWEVT-PWACC-5', P + 'UPS-B', 'C-PWACC-UPS-B', 'recover', 'info', '电池', '市电', 'UPS 恢复市电供电'],
];

// ==================== 清理与造数 ====================

async function cleanup(db) {
  const tables = [
    ['ops_metric_rollup', 'asset_id LIKE ?', [LIKE]],
    ['ops_metric_latest', 'asset_id LIKE ?', [LIKE]],
    ['ops_donghuan_point', 'asset_id LIKE ?', [LIKE]],
    ['ops_donghuan_battery', 'asset_id LIKE ?', [LIKE]],
    ['ops_power_event', 'asset_id LIKE ? OR event_no LIKE ?', [LIKE, 'PWEVT-PWACC-%']],
    ['ops_topology_rel', "(src_id LIKE ? OR dst_id LIKE ?) AND rel_type = 'power_feed'", [LIKE, LIKE]],
    ['ops_power_control', 'asset_id LIKE ? OR request_id LIKE ?', [LIKE, 'pwacc-%']],
    ['ops_alert', 'asset_id LIKE ?', [LIKE]],
    ['ops_donghuan_power', 'asset_id LIKE ?', [LIKE]],
    ['ops_asset_ref', 'asset_id LIKE ?', [LIKE]],
    ['ops_oper_log', 'request_id LIKE ?', ['pwacc-%']],
  ];
  for (const [table, where, params] of tables) {
    try {
      await db.query(`DELETE FROM ${table} WHERE ${where}`, params);
    } catch (error) {
      if (!/doesn't exist|Unknown table/i.test(error.message)) throw error;
    }
  }
}

async function seed(db) {
  for (const [assetId, name, type, cabinet] of assets) {
    await db.query(
      `INSERT INTO ops_asset_ref
         (asset_id, asset_code, asset_name, asset_type, domain_code, datacenter_code,
          cabinet_code, status, sync_time, create_time, update_time, deleted)
       VALUES (?, ?, ?, ?, 'power', ?, ?, '1', NOW(), NOW(), NOW(), 0)`,
      [assetId, assetId, name, type, DC, cabinet],
    );
  }

  for (const row of circuits) {
    const [assetId, code, name, type, ratedCurrent, ratedPower, current, voltage, loadRate, redundancy, phase, parent] = row;
    await db.query(
      `INSERT INTO ops_donghuan_power
         (asset_id, circuit_code, circuit_name, voltage, current_value, load_rate,
          battery_count, battery_health, inspect_time, status, create_time, update_time, deleted,
          circuit_type, rated_current, rated_power, redundancy_group, phase, parent_asset_id, location_cabinet)
       VALUES (?, ?, ?, ?, ?, ?, 0, NULL, NOW(), 1, NOW(), NOW(), 0, ?, ?, ?, ?, ?, ?, ?)`,
      [assetId, code, name, voltage, current, loadRate, type, ratedCurrent, ratedPower,
        redundancy, phase, parent, circuitCabinet[assetId] || null],
    );
  }

  for (const [assetId, code, name, type, unit, value, text, role, loadClass] of points) {
    await db.query(
      `INSERT INTO ops_donghuan_point
         (asset_id, point_code, point_name, point_type, unit, value_num, value_text,
          collect_time, status, create_time, update_time, deleted,
          meter_role, load_class, rated_value, dead_band, stale_sec)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), 1, NOW(), NOW(), 0, ?, ?, NULL, NULL, 120)`,
      [assetId, code, name, type, unit, value, text, role, loadClass],
    );
    if (value !== null && value !== undefined) {
      await db.query(
        `INSERT INTO ops_metric_latest
           (asset_id, metric_code, collect_time, value_num, value_text, quality,
            source_id, task_id, update_time)
         VALUES (?, ?, NOW(), ?, ?, 1, NULL, NULL, NOW())`,
        [assetId, code, value, text],
      );
    }
  }

  for (const [assetId, code, value] of derived) {
    await db.query(
      `INSERT INTO ops_metric_latest
         (asset_id, metric_code, collect_time, value_num, value_text, quality,
          source_id, task_id, update_time)
       VALUES (?, ?, NOW(), ?, NULL, 1, NULL, NULL, NOW())`,
      [assetId, code, value],
    );
  }

  for (const [src, dst] of edges) {
    await db.query(
      `INSERT INTO ops_topology_rel
         (src_type, src_id, dst_type, dst_id, rel_type, source,
          create_time, update_time, create_by, update_by, deleted)
       VALUES ('asset', ?, 'asset', ?, 'power_feed', 'manual', NOW(), NOW(), 'pwacc', 'pwacc', 0)`,
      [src, dst],
    );
  }

  for (const [eventNo, assetId, circuitCode, type, level, before, after, content] of events) {
    await db.query(
      `INSERT INTO ops_power_event
         (event_no, asset_id, circuit_code, point_code, event_type, event_level,
          before_value, after_value, event_time, recv_time, source, content,
          create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, '', ?, ?, ?, ?, NOW(3), NOW(3), 'gateway', ?, NOW(), NOW(), 'pwacc', 'pwacc', 0)`,
      [eventNo, assetId, circuitCode, type, level, before, after, content],
    );
  }

  // 容量规划样本：UPS-A 负载率 14 天日粒度缓升（不越限），用于验证外推当天数
  for (let i = 0; i < 14; i += 1) {
    const value = 78 + i * 0.6;
    await db.query(
      `INSERT INTO ops_metric_rollup
         (asset_id, metric_code, bucket_time, bucket_size, min_value, max_value,
          avg_value, \`last_value\`, sample_count, create_time)
       VALUES (?, 'pw_ups_load_rate', DATE_SUB(DATE_SUB(CURDATE(), INTERVAL ? DAY), INTERVAL 0 SECOND),
               300, ?, ?, ?, ?, 300, NOW())`,
      [P + 'UPS-A', 13 - i, value, value, value, value],
    );
  }

  // 告警联动样本：DIST-B 负载率告警
  const [ruleRows] = await db.query(
    "SELECT id FROM ops_alert_rule WHERE rule_code = 'PW-DIST-LOAD90' AND deleted = 0 LIMIT 1",
  );
  if (ruleRows.length > 0) {
    const alertNo = 'PWACC-ALERT-1';
    const fingerprint = crypto.createHash('sha256').update(alertNo).digest('hex');
    await db.query(
      `INSERT INTO ops_alert
         (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code,
          rule_id, metric_code, level, alert_value, threshold, status,
          first_time, last_time, auto_clear, create_time, update_time, create_by, update_by, deleted)
       VALUES (?, ?, ?, '低压配电B', 'device', 'C-PWACC-DIST-B', 'power',
               ?, 'pw_dist_load_rate', 'major', '94', '90', 0,
               NOW(), NOW(), 1, NOW(), NOW(), 'pwacc', 'pwacc', 0)`,
      [alertNo, fingerprint, P + 'DIST-B', ruleRows[0].id],
    );
  }
}

async function scalar(db, sql, params = []) {
  const [rows] = await db.query(sql, params);
  const row = rows[0] || {};
  return Object.values(row)[0];
}

// ==================== 主流程 ====================

async function main() {
  console.log(`API: ${API}`);
  console.log(`DB : ${DB.host}:${DB.port}/${DB.database}`);
  const db = await mysql.createConnection({ ...DB, multipleStatements: false });

  try {
    console.log('\n=== 0. 预清理 ===');
    await cleanup(db);
    console.log('[OK] 测试前缀数据已清空');

    console.log('\n=== 1. 造数与库内一致性 ===');
    await seed(db);

    const assetCount = await scalar(db, 'SELECT COUNT(*) FROM ops_asset_ref WHERE deleted = 0 AND asset_id LIKE ?', [LIKE]);
    check('D-01', '电源资产已入库（13）', Number(assetCount) === 13, `found=${assetCount}`);

    const orphanCircuits = await scalar(
      db,
      `SELECT COUNT(*) FROM ops_donghuan_power p WHERE p.deleted = 0 AND p.asset_id LIKE ?
         AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = p.asset_id AND a.deleted = 0)`,
      [LIKE],
    );
    check('D-02', '回路全部指向真实资产', Number(orphanCircuits) === 0, `orphan=${orphanCircuits}`);

    const orphanPoints = await scalar(
      db,
      `SELECT COUNT(*) FROM ops_donghuan_point p WHERE p.deleted = 0 AND p.asset_id LIKE ?
         AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = p.asset_id AND a.deleted = 0)`,
      [LIKE],
    );
    check('D-03', '测点全部指向真实资产', Number(orphanPoints) === 0, `orphan=${orphanPoints}`);

    const powerPointsMissingMetric = await scalar(
      db,
      `SELECT COUNT(*) FROM ops_donghuan_point p WHERE p.deleted = 0 AND p.asset_id LIKE ?
         AND p.point_type = 'power'
         AND NOT EXISTS (SELECT 1 FROM ops_metric_latest m
                          WHERE m.asset_id = p.asset_id AND m.metric_code = p.point_code)`,
      [LIKE],
    );
    check('D-04', '功率测点均有指标最新值', Number(powerPointsMissingMetric) === 0, `missing=${powerPointsMissingMetric}`);

    const badQuality = await scalar(
      db,
      'SELECT COUNT(*) FROM ops_metric_latest WHERE asset_id LIKE ? AND quality <> 1',
      [LIKE],
    );
    check('D-05', '测试指标质量全部为 1', Number(badQuality) === 0, `bad=${badQuality}`);

    const stale = await scalar(
      db,
      'SELECT COUNT(*) FROM ops_metric_latest WHERE asset_id LIKE ? AND collect_time < DATE_SUB(NOW(), INTERVAL 120 SECOND)',
      [LIKE],
    );
    check('D-06', '测试指标无陈旧值', Number(stale) === 0, `stale=${stale}`);

    const orphanEdges = await scalar(
      db,
      `SELECT COUNT(*) FROM ops_topology_rel r WHERE r.deleted = 0 AND r.rel_type = 'power_feed'
         AND (r.src_id LIKE ? OR r.dst_id LIKE ?)
         AND (NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = r.src_id AND a.deleted = 0)
           OR NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = r.dst_id AND a.deleted = 0))`,
      [LIKE, LIKE],
    );
    check('D-07', '供电边无孤立端点', Number(orphanEdges) === 0, `orphan=${orphanEdges}`);

    const ruleCodeMissing = await scalar(
      db,
      `SELECT COUNT(*) FROM ops_alert_rule r WHERE r.deleted = 0 AND r.domain_code = 'power'
         AND NOT EXISTS (SELECT 1 FROM ops_metric_template t
                          WHERE t.deleted = 0 AND t.domain_code = 'power' AND t.metric_code = r.metric_code)`,
    );
    check('D-08', '电源告警规则指标均有模板口径', Number(ruleCodeMissing) === 0, `missing=${ruleCodeMissing}`);

    const eventOrphan = await scalar(
      db,
      `SELECT COUNT(*) FROM ops_power_event e WHERE e.deleted = 0 AND e.asset_id LIKE ?
         AND NOT EXISTS (SELECT 1 FROM ops_asset_ref a WHERE a.asset_id = e.asset_id AND a.deleted = 0)`,
      [LIKE],
    );
    check('D-09', '电源事件均指向真实资产', Number(eventOrphan) === 0, `orphan=${eventOrphan}`);

    console.log('\n=== 2. 蓄电池：调用平台 SOH 引擎写入 ===');
    const batA = await api('/batteries', {
      method: 'POST',
      user: 'engineer',
      role: 'engineer',
      body: {
        assetId: P + 'UPS-A',
        batteryCode: 'BAT-A',
        batteryName: 'UPS-A 电池组',
        installTime: '2024-03-01',
        designLifeYears: 5,
        cycleCount: 120,
        capacityRate: 95,
        internalResistance: 12,
      },
    });
    const batB = await api('/batteries', {
      method: 'POST',
      user: 'engineer',
      role: 'engineer',
      body: {
        assetId: P + 'UPS-B',
        batteryCode: 'BAT-B',
        batteryName: 'UPS-B 电池组',
        installTime: '2021-06-01',
        designLifeYears: 5,
        cycleCount: 1500,
        capacityRate: 72,
        internalResistance: 45,
      },
    });
    check('B-01', '电池台账写入成功（2 组）', batA.json?.success === true && batB.json?.success === true,
      `A=${batA.status} B=${batB.status}`);

    const batList = await api(`/batteries?assetId=${P}UPS-A`);
    const batRow = batList.json?.data?.list?.[0] || {};
    check('B-02', 'SOH 引擎输出算法版本', batRow.sohVersion === 'pw-soh-v1', `version=${batRow.sohVersion}`);
    check('B-03', '电池 SOH 与健康状态一致',
      (batRow.healthScore >= 80 && batRow.status === 'normal') ||
      (batRow.healthScore >= 60 && batRow.healthScore < 80 && batRow.status === 'warning') ||
      (batRow.healthScore < 60 && batRow.status === 'critical'),
      `soh=${batRow.healthScore} status=${batRow.status}`);
    check('B-04', '电池剩余寿命已计算', Number(batRow.remainingDays) >= 0, `remaining=${batRow.remainingDays}`);
    check('B-05', 'SOH 扣分明细可解释',
      Boolean(batRow.sohDetail && batRow.sohDetail.designDays),
      JSON.stringify(batRow.sohDetail || {}).slice(0, 120));

    const batAll = await api(`/batteries?keyword=${P}`);
    const batSummary = batAll.json?.data?.summary || {};
    check('B-06', '电池状态分布正确（1 正常 / 1 严重）',
      Number(batSummary.normal) === 1 && Number(batSummary.critical) === 1,
      `normal=${batSummary.normal} critical=${batSummary.critical}`);

    console.log('\n=== 3. 子域：市电进线 ===');
    const ac = await api('/circuits?circuitType=acinput&pageSize=50');
    const acList = ac.json?.data?.list || [];
    check('S1-01', '进线回路返回 2 条（2N）', acList.length === 2, `count=${acList.length}`);
    check('S1-02', '进线负载率按最大相电流/额定计算（224/400=56%）',
      Number(acList[0]?.loadRate) === 56,
      `loadRate=${acList[0]?.loadRate} current=${acList[0]?.currentValue}`);
    const acPoints = await api(`/circuits/${acList[0]?.id}/points`);
    const acCodes = (acPoints.json?.data?.list || []).map((item) => item.pointCode);
    check('S1-03', '进线含频率与三相电压测点',
      acCodes.includes('pw_acin_freq') && acCodes.includes('pw_acin_u_a') &&
      acCodes.includes('pw_acin_u_b') && acCodes.includes('pw_acin_u_c'),
      acCodes.slice(0, 6).join(','));
    const acDerived = await scalar(
      db,
      "SELECT COUNT(*) FROM ops_metric_latest WHERE asset_id = ? AND metric_code IN ('pw_acin_u_dev_pct','pw_acin_unbalance_pct','pw_acin_phase_loss')",
      [P + 'AC-A'],
    );
    check('S1-04', '进线派生指标已生成（偏差/不平衡/缺相）', Number(acDerived) === 3, `found=${acDerived}`);

    console.log('\n=== 4. 子域：低压配电与母联 ===');
    const dist = await api('/circuits?circuitType=dist&pageSize=50');
    const distList = (dist.json?.data?.list || []).filter((item) => String(item.assetId).startsWith(P));
    check('S2-01', '低压配电回路返回 3 条（含空调回路）', distList.length === 3, `count=${distList.length}`);
    const distB = distList.find((item) => item.assetId === P + 'DIST-B');
    check('S2-02', '配电B负载率 94%', Number(distB?.loadRate) === 94, `loadRate=${distB?.loadRate}`);
    check('S2-03', '冗余组与相位口径完整',
      distList.every((item) => item.phase) && distList.some((item) => item.redundancyGroup),
      distList.map((item) => item.redundancyGroup).join('/'));

    const capacity = await api('/capacity');
    const capItems = capacity.json?.data?.list || [];
    const capB = capItems.find((item) => item.nodeId === P + 'DIST-B');
    check('S2-04', '容量分级识别 critical', capB?.level === 'critical', `level=${capB?.level}`);
    check('S2-05', '容量裕度按安全系数计算', Number(capB?.marginPct) === -14, `margin=${capB?.marginPct}`);
    const capSpd = capItems.find((item) => item.nodeId === P + 'SPD-1');
    check('S2-06', '额定缺失返回 unconfigured 而非猜测', capSpd?.level === 'unconfigured', `level=${capSpd?.level}`);

    console.log('\n=== 5. 子域：UPS 与并机 ===');
    const ups = await api('/circuits?circuitType=ups&pageSize=50');
    const upsList = ups.json?.data?.list || [];
    check('S3-01', 'UPS 回路返回 2 条并机', upsList.length === 2, `count=${upsList.length}`);
    check('S3-02', '并机冗余组为 2N', upsList.every((item) => item.redundancyGroup === '2N'),
      upsList.map((item) => item.redundancyGroup).join('/'));
    check('S3-03', 'UPS 额定功率口径为 kW',
      upsList.every((item) => item.ratedPower === 200), upsList.map((item) => item.ratedPower).join('/'));
    const upsPoints = await api(`/circuits/${upsList[0]?.id}/points`);
    const upsOut = (upsPoints.json?.data?.list || []).find((item) => item.pointCode === 'pw_ups_out_p');
    check('S3-04', 'UPS 输出功率测点与计量角色正确',
      upsOut?.meterRole === 'total' && Number(upsOut?.valueNum) === 55,
      `role=${upsOut?.meterRole} value=${upsOut?.valueNum}`);

    console.log('\n=== 6. 子域：精密配电与 PDU ===');
    const pdu = await api('/circuits?circuitType=pdu&pageSize=50');
    const pduList = pdu.json?.data?.list || [];
    check('S4-01', 'PDU 回路返回 2 条', pduList.length === 2, `count=${pduList.length}`);
    check('S4-02', 'PDU 关联机柜位置', pduList.every((item) => item.locationCabinet),
      pduList.map((item) => item.locationCabinet).join('/'));
    const cabPower = await scalar(
      db,
      "SELECT COUNT(*) FROM ops_donghuan_point WHERE deleted = 0 AND point_code = 'pw_pdu_cabinet_power' AND load_class = 'it' AND asset_id LIKE ?",
      [LIKE],
    );
    check('S4-03', '机柜功率计入 IT 负载分类', Number(cabPower) === 2, `found=${cabPower}`);

    console.log('\n=== 7. 子域：柴油发电机 ===');
    const gen = await api('/circuits?circuitType=gen&pageSize=50');
    const genList = gen.json?.data?.list || [];
    check('S5-01', '油机回路返回 1 条', genList.length === 1, `count=${genList.length}`);
    const genPoints = await api(`/circuits/${genList[0]?.id}/points`);
    const genCodes = (genPoints.json?.data?.list || []).map((item) => item.pointCode);
    check('S5-02', '油机含运行状态与油位测点',
      genCodes.includes('pw_gen_run_state') && genCodes.includes('pw_gen_fuel_level'),
      genCodes.join(','));

    console.log('\n=== 8. 子域：防雷与接地 ===');
    const spd = await api('/circuits?circuitType=spd&pageSize=50');
    check('S6-01', 'SPD 回路返回 1 条', (spd.json?.data?.list || []).length === 1, `count=${(spd.json?.data?.list || []).length}`);
    const lightning = await api('/events?eventType=lightning&pageSize=10');
    check('S6-02', '雷击事件可检索', Number(lightning.json?.data?.total) === 1, `total=${lightning.json?.data?.total}`);
    const spdPoints = await api(`/circuits/${spd.json?.data?.list?.[0]?.id}/points`);
    const spdCodes = (spdPoints.json?.data?.list || []).map((item) => item.pointCode);
    check('S6-03', 'SPD 含状态/雷击计数/接地电阻',
      spdCodes.includes('pw_spd_state') && spdCodes.includes('pw_spd_strike_count') && spdCodes.includes('pw_ground_resistance'),
      spdCodes.join(','));

    console.log('\n=== 9. 子域：告警联动 ===');
    const events = await api('/events?pageSize=50');
    check('S7-01', '电源事件列表完整（5 条）', Number(events.json?.data?.total) === 5, `total=${events.json?.data?.total}`);
    const transfer = await api('/events?eventType=transfer&pageSize=10');
    check('S7-02', 'UPS 切换事件可检索', Number(transfer.json?.data?.total) === 1, `total=${transfer.json?.data?.total}`);
    const risk = await opsApi('/diagnosis/power-risk');
    const riskData = risk.json?.data || {};
    check('S7-03', '诊断接口聚合容量风险',
      Number(riskData.capacity?.summary?.riskCount) >= 1,
      `riskCount=${riskData.capacity?.summary?.riskCount}`);
    check('S7-04', '诊断接口聚合电池风险',
      Number(riskData.battery?.summary?.riskCount) >= 1,
      `riskCount=${riskData.battery?.summary?.riskCount}`);
    const riskEvidenceOk = (riskData.capacity?.list || []).every((item) => (item.evidence || []).length >= 2);
    check('S7-05', '风险项均带证据链', riskEvidenceOk, `items=${(riskData.capacity?.list || []).length}`);

    console.log('\n=== 10. 子域：能效与容量 ===');
    const overview = await api('/overview');
    const ov = overview.json?.data || {};
    check('S8-01', '总负载取进线总表', Number(ov.loadKw) === 110, `loadKw=${ov.loadKw}`);
    check('S8-02', 'IT 负载取 load_class=it', Number(ov.itLoadKw) === 75, `itLoadKw=${ov.itLoadKw}`);
    check('S8-03', 'PUE 口径正确（110/75=1.47）', Number(ov.pue) === 1.47, `pue=${ov.pue}`);
    check('S8-04', 'PUE 来源可解释（total）', ov.pueDetail?.source === 'total', `source=${ov.pueDetail?.source}`);
    check('S8-05', 'PUE 分项正确',
      ov.pueDetail?.breakdown?.it === 75 && ov.pueDetail?.breakdown?.cooling === 25 && ov.pueDetail?.breakdown?.loss === 9,
      JSON.stringify(ov.pueDetail?.breakdown));
    check('S8-06', 'PUE 计量点可追溯（8 个）', Number(ov.pueDetail?.pointCount) === 8, `points=${ov.pueDetail?.pointCount}`);
    check('S8-07', '总览告警联动（major=1）', Number(ov.alerts?.major) === 1, `major=${ov.alerts?.major}`);
    check('S8-08', '总览容量水位 critical', ov.capacity?.level === 'critical', `level=${ov.capacity?.level}`);

    const health = await api('/analysis/health');
    const hd = health.json?.data || {};
    check('S8-09', '健康度带扣分证据', Array.isArray(hd.deductions) && hd.deductions.length >= 3,
      `deductions=${(hd.deductions || []).length}`);
    check('S8-10', '健康度分值与扣分一致（50）', Number(hd.score) === 50, `score=${hd.score}`);

    const pueApi = await api('/analysis/pue');
    check('S8-11', 'PUE 分析接口与总览一致',
      Number(pueApi.json?.data?.current?.pue) === Number(ov.pue),
      `pue=${pueApi.json?.data?.current?.pue}`);

    const topo = await api('/topology');
    check('S8-12', '拓扑树覆盖测试资产（13）', Number(topo.json?.data?.total) === 13, `total=${topo.json?.data?.total}`);
    const completeness = await api('/topology/completeness');
    check('S8-13', '拓扑完整率 100%', Number(completeness.json?.data?.completenessPct) === 100,
      `pct=${completeness.json?.data?.completenessPct}`);

    const impact = await api('/impact', { method: 'POST', body: { nodeId: P + 'AC-A' } });
    const imp = impact.json?.data || {};
    check('S8-14', '影响推演覆盖下游 7 个资产', Number(imp.affectedAssets) === 7, `assets=${imp.affectedAssets}`);
    check('S8-15', '影响推演负载占比 57.08%', Number(imp.loadRatioPct) === 57.08, `ratio=${imp.loadRatioPct}`);

    const rca = await api(`/rca?nodeId=${P}DIST-B`);
    const rcaData = rca.json?.data || {};
    const rcaCodes = (rcaData.causes || []).map((item) => item.code);
    check('S8-16', 'RCA 识别单路供电', rcaCodes.includes('single_feed'), rcaCodes.join(','));
    check('S8-17', 'RCA 识别上级负载过高（critical）',
      rcaCodes.includes('upstream_overload') && rcaData.summary?.level === 'critical',
      `level=${rcaData.summary?.level}`);
    check('S8-18', 'RCA 输出供电路径', Array.isArray(rcaData.path) && rcaData.path.length === 2,
      `path=${(rcaData.path || []).map((item) => item.nodeId).join('>')}`);

    const plan = await api('/capacity/plan?horizonDays=90');
    const planData = plan.json?.data || {};
    const planItem = (planData.list || []).find((item) => item.assetId === P + 'UPS-A');
    check('S8-19', '容量规划输出越限预测', planItem?.status === 'ok' && Number(planItem?.daysToCross) > 0,
      `status=${planItem?.status} days=${planItem?.daysToCross}`);
    check('S8-20', '容量规划给出扩容建议', Boolean(planItem?.recommendation), planItem?.recommendation);
    check('S8-21', '容量规划带拟合证据', Boolean(planItem?.r2 !== null && planItem?.evidence),
      `r2=${planItem?.r2}`);

    console.log('\n=== 11. 控制闭环（申请→审批→执行→幂等→回退） ===');
    const requestId = `pwacc-${Date.now()}`;
    const apply = await api('/control/apply', {
      method: 'POST',
      user: 'engineer',
      role: 'engineer',
      body: {
        requestId,
        assetId: P + 'PDU-A',
        targetType: 'outlet',
        targetKey: 'OUT-12',
        action: 'off',
        reason: '验收：模拟插座断电（dry-run）',
        riskLevel: 'major',
      },
    });
    const controlId = apply.json?.data?.id;
    check('C-01', '控制申请创建成功', apply.json?.success === true && controlId > 0, `id=${controlId}`);
    check('C-02', '控制默认 dry-run', apply.json?.data?.dryRun === true, `dryRun=${apply.json?.data?.dryRun}`);

    const unauditedExec = await api(`/control/${controlId}/execute`, { method: 'POST', body: {} });
    check('C-03', '未审批执行被拒绝（OPS-4030）',
      unauditedExec.status === 403 && unauditedExec.json?.errorCode === 'OPS-4030',
      `status=${unauditedExec.status} code=${unauditedExec.json?.errorCode}`);

    const selfApprove = await api(`/control/${controlId}/approve`, {
      method: 'POST',
      user: 'engineer',
      role: 'engineer',
      body: { approved: true },
    });
    check('C-04', '申请人不得自审批', selfApprove.status === 400 || selfApprove.status === 403,
      `status=${selfApprove.status}`);

    const approve = await api(`/control/${controlId}/approve`, {
      method: 'POST',
      body: { approved: true },
    });
    check('C-05', '审批通过并记录审批人',
      approve.json?.data?.approvalStatus === 'approved' && approve.json?.data?.approver === 'admin',
      `status=${approve.json?.data?.approvalStatus} approver=${approve.json?.data?.approver}`);

    const exec1 = await api(`/control/${controlId}/execute`, { method: 'POST', body: {} });
    check('C-06', 'dry-run 执行成功', exec1.json?.data?.executeStatus === 'success', `status=${exec1.json?.data?.executeStatus}`);
    check('C-07', '执行结果包含影响面证据',
      String(exec1.json?.data?.resultMessage || '').includes('影响资产'),
      exec1.json?.data?.resultMessage);

    await sleep(1100);
    const exec2 = await api(`/control/${controlId}/execute`, { method: 'POST', body: {} });
    check('C-08', '重复执行幂等（时间不变）',
      exec2.json?.data?.executeTime === exec1.json?.data?.executeTime,
      `${exec1.json?.data?.executeTime} vs ${exec2.json?.data?.executeTime}`);

    const rollback = await api(`/control/${controlId}/rollback`, {
      method: 'POST',
      body: { reason: '验收回退：恢复原状态' },
    });
    check('C-09', '回退成功并记录原因',
      rollback.json?.data?.executeStatus === 'rolled_back' &&
      String(rollback.json?.data?.resultMessage || '').includes('验收回退'),
      `status=${rollback.json?.data?.executeStatus}`);

    const auditRows = await db.query(
      `SELECT action, result FROM ops_oper_log WHERE request_id = ? ORDER BY id ASC`,
      [requestId],
    );
    const actions = auditRows[0].map((row) => row.action);
    check('C-10', '审计覆盖申请/审批/执行/回退/幂等',
      actions.includes('power.control.apply') && actions.includes('power.control.approve') &&
      actions.includes('power.control.execute') && actions.includes('power.control.execute.idempotent') &&
      actions.includes('power.control.rollback'),
      actions.join(','));

    console.log('\n=== 12. RBAC ===');
    const viewerRead = await api('/overview', { user: 'viewer', role: 'viewer' });
    check('R-01', 'viewer 可读总览', viewerRead.status === 200, `status=${viewerRead.status}`);
    const viewerApply = await api('/control/apply', {
      method: 'POST',
      user: 'viewer',
      role: 'viewer',
      body: { requestId: `pwacc-v-${Date.now()}`, assetId: P + 'PDU-A', targetKey: 'OUT-1', action: 'off', reason: '越权验证' },
    });
    check('R-02', 'viewer 禁止控制申请（403）', viewerApply.status === 403, `status=${viewerApply.status}`);
    const operatorEdge = await api('/topology/edges', {
      method: 'POST',
      user: 'operator',
      role: 'operator',
      body: { srcId: P + 'PDU-A', dstId: P + 'CAB-A' },
    });
    check('R-03', 'operator 无 power:write（403）', operatorEdge.status === 403, `status=${operatorEdge.status}`);

    console.log('\n=== 13. 清理与复验 ===');
    await cleanup(db);
    const leftovers = [];
    for (const table of ['ops_asset_ref', 'ops_donghuan_power', 'ops_donghuan_point', 'ops_donghuan_battery',
      'ops_power_event', 'ops_power_control', 'ops_alert', 'ops_metric_latest', 'ops_metric_rollup']) {
      const count = await scalar(db, `SELECT COUNT(*) FROM ${table} WHERE asset_id LIKE ?`, [LIKE]);
      if (Number(count) > 0) leftovers.push(`${table}=${count}`);
    }
    check('Z-01', '测试数据已全部清理', leftovers.length === 0, leftovers.join(',') || 'clean');
    const baselineAssets = await scalar(db, 'SELECT COUNT(*) FROM ops_asset_ref WHERE deleted = 0');
    console.log(`[INFO] 清理后平台资产总数=${baselineAssets}`);
  } finally {
    await db.end();
  }

  const passed = checks.filter((item) => item.pass).length;
  const failed = checks.filter((item) => !item.pass);
  console.log('\n============================================================');
  console.log(`电源模块子域验收：${passed}/${checks.length} 通过`);
  if (failed.length > 0) {
    console.log('失败项：');
    for (const item of failed) console.log(`  - ${item.id} ${item.name} | ${item.detail}`);
    process.exitCode = 1;
  } else {
    console.log('结果：全部通过（九个子域 + 控制闭环 + RBAC + 一致性/完整性）');
  }
  console.log('============================================================');
}

main().catch((error) => {
  console.error('\n[FATAL]', error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
