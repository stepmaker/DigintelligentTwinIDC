-- ============================================================================
-- 智慧运维模块演示种子数据（可重复执行，INSERT IGNORE 保证幂等）
-- 版本：002_seed_demo
-- 内容：3 个 HTTP 数据源 / 5 个指标模板 / 2 条告警规则
-- ============================================================================

INSERT IGNORE INTO ops_collect_source
  (source_code, source_name, domain_code, protocol, asset_id, host, port,
   config_json, status, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('demo_http_device_01', '演示-设备监控源 01', 'device', 'http',
   'demo-device-01', '127.0.0.1', 9101,
   JSON_OBJECT('path', '/metrics', 'mapping', JSON_OBJECT('cpu_usage', 'cpu', 'memory_usage', 'mem')),
   1, NOW(), NOW(), 'system', 'system', 0),
  ('demo_http_donghuan_01', '演示-动环监控源 01', 'donghuan', 'http',
   'demo-donghuan-01', '127.0.0.1', 9102,
   JSON_OBJECT('path', '/metrics', 'mapping', JSON_OBJECT('temperature', 'temp', 'humidity', 'hum')),
   1, NOW(), NOW(), 'system', 'system', 0),
  ('demo_http_network_01', '演示-网络监控源 01', 'network', 'http',
   'demo-network-01', '127.0.0.1', 9103,
   JSON_OBJECT('path', '/metrics', 'mapping', JSON_OBJECT('port_in_octets', 'in', 'port_out_octets', 'out')),
   1, NOW(), NOW(), 'system', 'system', 0);

INSERT IGNORE INTO ops_metric_template
  (metric_code, metric_name, domain_code, data_type, unit, value_range_code,
   oid, point_addr, scale, status, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('cpu_usage', 'CPU 使用率', 'device', 'number', '%', NULL, NULL, NULL, 1, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('memory_usage', '内存使用率', 'device', 'number', '%', NULL, NULL, NULL, 1, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('temperature', '温度', 'donghuan', 'number', '℃', NULL, NULL, NULL, 1, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('humidity', '湿度', 'donghuan', 'number', '%RH', NULL, NULL, NULL, 1, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('port_in_octets', '端口入流量', 'network', 'number', 'bytes', NULL, NULL, NULL, 1, 1,
   NOW(), NOW(), 'system', 'system', 0);

INSERT IGNORE INTO ops_alert_rule
  (rule_code, rule_name, domain_code, metric_code, operator, threshold,
   duration_sec, level, silence_sec, notify_channels, auto_ticket, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('demo_cpu_high', '演示-CPU 使用率过高', 'device', 'cpu_usage', 'gt', 85,
   300, 'major', 600, JSON_ARRAY('dingtalk'), 0, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('demo_temp_high', '演示-机房温度过高', 'donghuan', 'temperature', 'gt', 30,
   120, 'critical', 300, JSON_ARRAY('dingtalk', 'email'), 1, 1,
   NOW(), NOW(), 'system', 'system', 0);

INSERT IGNORE INTO ops_alert_rule_scope
  (rule_id, scope_type, scope_value, create_time, update_time, create_by, update_by, deleted)
SELECT r.id, 'all', '', NOW(), NOW(), 'system', 'system', 0
  FROM ops_alert_rule r
 WHERE r.rule_code IN ('demo_cpu_high', 'demo_temp_high') AND r.deleted = 0;
