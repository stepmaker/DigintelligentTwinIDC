-- ---------------------------------------------------------------------------
-- 019 电源管理模块种子：指标模板 + 告警规则 + 规则作用域
-- 说明：全部使用 ON DUPLICATE KEY UPDATE，可重复执行；不改动用户已调阈值名称以外的配置。
-- ---------------------------------------------------------------------------

-- ==================== 指标模板 ====================
INSERT INTO ops_metric_template
  (metric_code, metric_name, domain_code, data_type, unit, scale, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('pw_acin_u_a', 'A相电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_u_b', 'B相电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_u_c', 'C相电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_i_a', 'A相电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_i_b', 'B相电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_i_c', 'C相电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_p_total', '进线有功功率', 'power', 'number', 'kW', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_q_total', '进线无功功率', 'power', 'number', 'kvar', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_pf', '功率因数', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_freq', '频率', 'power', 'number', 'Hz', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_ep', '进线累计电量', 'power', 'number', 'kWh', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_thd_u', '电压谐波畸变率', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_sw_state', '进线开关状态', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_protect_trip', '进线保护跳闸', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_dist_u', '配电电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_dist_i', '配电电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_dist_p', '配电有功功率', 'power', 'number', 'kW', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_dist_ep', '配电累计电量', 'power', 'number', 'kWh', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_dist_breaker_state', '断路器状态', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_dist_transfer_state', '母联切换状态', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_in_u', 'UPS输入电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_in_i', 'UPS输入电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_out_u', 'UPS输出电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_out_i', 'UPS输出电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_out_p', 'UPS输出功率', 'power', 'number', 'kW', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_mode', 'UPS运行模式', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_bat_v', 'UPS电池电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_bat_i', 'UPS电池电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_temp', 'UPS温度', 'power', 'number', '℃', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_fault_code', 'UPS故障码', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bat_string_v', '电池组电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bat_current', '电池电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bat_cell_v_max', '单体最高电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bat_cell_v_min', '单体最低电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bat_temp', '电池温度', 'power', 'number', '℃', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bat_soh', '电池健康度', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bat_capacity_ah', '电池额定容量', 'power', 'number', 'Ah', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_pdu_outlet_i', 'PDU插座电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_pdu_outlet_p', 'PDU插座功率', 'power', 'number', 'kW', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_pdu_branch_i', 'PDU支路电流', 'power', 'number', 'A', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_pdu_cabinet_power', '机柜功率', 'power', 'number', 'kW', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_gen_u', '发电机电压', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_gen_f', '发电机频率', 'power', 'number', 'Hz', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_gen_p', '发电机功率', 'power', 'number', 'kW', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_gen_water_temp', '发电机水温', 'power', 'number', '℃', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_gen_oil_pressure', '发电机油压', 'power', 'number', 'kPa', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_gen_speed', '发电机转速', 'power', 'number', 'rpm', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_gen_fuel_level', '发电机油位', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_gen_run_state', '发电机运行状态', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_spd_state', 'SPD状态', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_spd_strike_count', '雷击计数', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ground_resistance', '接地电阻', 'power', 'number', 'Ω', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_u_dev_pct', '电压偏差率', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_unbalance_pct', '三相不平衡度', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_acin_phase_loss', '缺相标记', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_dist_load_rate', '回路负载率', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_ups_load_rate', 'UPS负载率', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bat_delta_v', '电池单体压差', 'power', 'number', 'V', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bat_backup_min', '电池可支撑时长', 'power', 'number', 'min', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_capacity_margin_pct', '容量裕度', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_power_health', '电源健康度', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_pue', 'PUE', 'power', 'number', NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_collect_age_sec', '数据陈旧秒数', 'power', 'number', 's', 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('pw_bad_ratio_pct', '坏值比例', 'power', 'number', '%', 1, 1, NOW(), NOW(), 'system', 'system', 0)
ON DUPLICATE KEY UPDATE
  metric_name = VALUES(metric_name),
  domain_code = VALUES(domain_code),
  data_type = VALUES(data_type),
  unit = VALUES(unit),
  scale = VALUES(scale),
  status = VALUES(status),
  update_time = VALUES(update_time),
  deleted = 0;

-- ==================== 告警规则 ====================
INSERT INTO ops_alert_rule
  (rule_code, rule_name, domain_code, metric_code, operator, threshold, duration_sec,
   level, silence_sec, notify_channels, auto_ticket, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('PW-AC-OV', '进线过压', 'power', 'pw_acin_u_dev_pct', 'gt', 10, 3, 'major', 300, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-AC-UV', '进线欠压', 'power', 'pw_acin_u_dev_pct', 'lt', -10, 3, 'major', 300, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-AC-LOSS', '进线失电', 'power', 'pw_acin_u_dev_pct', 'lt', -70, 1, 'critical', 60, NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-AC-PHASE', '进线缺相', 'power', 'pw_acin_phase_loss', 'eq', 1, 0, 'critical', 60, NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-AC-UNBAL', '三相不平衡', 'power', 'pw_acin_unbalance_pct', 'gt', 15, 30, 'warning', 600, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-AC-FREQ-L', '频率下限', 'power', 'pw_acin_freq', 'lt', 49.5, 2, 'warning', 300, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-AC-FREQ-H', '频率上限', 'power', 'pw_acin_freq', 'gt', 50.5, 2, 'warning', 300, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-DIST-LOAD80', '回路负载率关注', 'power', 'pw_dist_load_rate', 'gt', 80, 600, 'warning', 900, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-DIST-LOAD90', '回路负载率过载', 'power', 'pw_dist_load_rate', 'gt', 90, 600, 'major', 600, NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-DIST-TRIP', '回路跳闸（事件派生，默认停用）', 'power', 'pw_dist_breaker_state', 'eq', 0, 0, 'major', 60, NULL, 1, 0, NOW(), NOW(), 'system', 'system', 0),
  ('PW-UPS-BATT', 'UPS转电池', 'power', 'pw_ups_mode', 'eq', 1, 0, 'major', 60, NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-UPS-BYPASS', 'UPS旁路运行', 'power', 'pw_ups_mode', 'eq', 2, 0, 'major', 300, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-UPS-LOAD', 'UPS负载率过高', 'power', 'pw_ups_load_rate', 'gt', 80, 300, 'warning', 600, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-UPS-FAULT', 'UPS故障码', 'power', 'pw_ups_fault_code', 'ne', 0, 0, 'critical', 60, NULL, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-BAT-DELTA', '电池单体压差', 'power', 'pw_bat_delta_v', 'gt', 0.08, 0, 'warning', 900, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-BAT-TEMP', '电池高温', 'power', 'pw_bat_temp', 'gt', 35, 300, 'major', 600, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-BAT-SOH80', '电池健康度预警', 'power', 'pw_bat_soh', 'lt', 80, 0, 'warning', 3600, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-GEN-START', '发电机启动失败（派生，默认停用）', 'power', 'pw_gen_run_state', 'eq', 0, 30, 'critical', 60, NULL, 1, 0, NOW(), NOW(), 'system', 'system', 0),
  ('PW-GEN-TEMP', '发电机高水温', 'power', 'pw_gen_water_temp', 'gt', 95, 60, 'major', 300, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-SPD-FAIL', 'SPD失效', 'power', 'pw_spd_state', 'eq', 0, 0, 'major', 900, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-DQ-ABSENCE', '电源数据陈旧', 'power', 'pw_collect_age_sec', 'gt', 120, 0, 'warning', 600, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0),
  ('PW-DQ-QUALITY', '电源坏值比例超限', 'power', 'pw_bad_ratio_pct', 'gt', 5, 900, 'warning', 1800, NULL, 0, 1, NOW(), NOW(), 'system', 'system', 0)
ON DUPLICATE KEY UPDATE
  rule_name = VALUES(rule_name),
  domain_code = VALUES(domain_code),
  metric_code = VALUES(metric_code),
  operator = VALUES(operator),
  threshold = VALUES(threshold),
  duration_sec = VALUES(duration_sec),
  level = VALUES(level),
  silence_sec = VALUES(silence_sec),
  auto_ticket = VALUES(auto_ticket),
  status = VALUES(status),
  update_time = VALUES(update_time),
  deleted = 0;

-- 作用域：全部电源规则限定在 power 域
INSERT INTO ops_alert_rule_scope
  (rule_id, scope_type, scope_value, create_time, update_time, create_by, update_by, deleted)
SELECT id, 'domain', 'power', NOW(), NOW(), 'system', 'system', 0
  FROM ops_alert_rule
 WHERE deleted = 0 AND rule_code LIKE 'PW-%'
ON DUPLICATE KEY UPDATE
  update_time = VALUES(update_time),
  deleted = 0;

-- ==================== 存量回路类型归类（仅按名称关键字，保守执行） ====================
UPDATE ops_donghuan_power
   SET circuit_type = 'ups'
 WHERE deleted = 0 AND circuit_type = 'dist'
   AND (circuit_name LIKE '%UPS%' OR circuit_code LIKE '%UPS%');

UPDATE ops_donghuan_power
   SET circuit_type = 'acinput'
 WHERE deleted = 0 AND circuit_type = 'dist'
   AND (circuit_name LIKE '%进线%' OR circuit_name LIKE '%市电%' OR circuit_code LIKE '%ACIN%');

UPDATE ops_donghuan_power
   SET circuit_type = 'pdu'
 WHERE deleted = 0 AND circuit_type = 'dist'
   AND (circuit_name LIKE '%PDU%' OR circuit_name LIKE '%列头%' OR circuit_code LIKE '%PDU%');

UPDATE ops_donghuan_power
   SET circuit_type = 'gen'
 WHERE deleted = 0 AND circuit_type = 'dist'
   AND (circuit_name LIKE '%油机%' OR circuit_name LIKE '%发电%' OR circuit_code LIKE '%GEN%');

UPDATE ops_donghuan_power
   SET circuit_type = 'spd'
 WHERE deleted = 0 AND circuit_type = 'dist'
   AND (circuit_name LIKE '%防雷%' OR circuit_name LIKE '%SPD%' OR circuit_code LIKE '%SPD%');
