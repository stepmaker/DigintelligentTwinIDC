-- ============================================================================
-- S1 数据标准种子数据（可重复执行）
-- 版本：002_seed_standard
-- ============================================================================

-- 编码规范
INSERT IGNORE INTO dg_code_spec
  (spec_code, spec_name, target_entity, target_field, regex, prefix, min_len, max_len, example,
   status, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('dc_code', '机房编码', 'datacenter', 'code', '^DC-[A-Z0-9]{3,8}$', 'DC-', 6, 11, 'DC-BJ01', 1, NOW(), NOW(), 'system', 'system', 0),
  ('cabinet_code', '机柜编码', 'cabinet', 'code', '^CAB-[A-Z0-9]{3,10}$', 'CAB-', 7, 14, 'CAB-A01-01', 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_sn', '设备序列号', 'device', 'serial_number', '^[A-Z0-9]{8,32}$', NULL, 8, 32, 'SN20260101', 1, NOW(), NOW(), 'system', 'system', 0),
  ('management_ip', '管理 IP', 'device', 'management_ip', '^(\\d{1,3}\\.){3}\\d{1,3}$', NULL, 7, 15, '10.10.1.21', 1, NOW(), NOW(), 'system', 'system', 0),
  ('u_position', 'U 位', 'device', 'u_start', '^\\d{1,2}$', NULL, 1, 2, '12', 1, NOW(), NOW(), 'system', 'system', 0);

-- 业务规则
INSERT IGNORE INTO dg_business_rule
  (rule_code, rule_name, rule_type, target_entity, rule_config, weight, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('device_asset_code_required', '设备资产编码必填', 'required', 'device',
   '{"field":"asset_code"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_sn_unique', '设备 SN 唯一', 'unique', 'device',
   '{"field":"serial_number"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_u_range', 'U 位范围 1-60', 'range', 'device',
   '{"field":"u_start","min":1,"max":60}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('device_ip_regex', '管理 IP 格式', 'regex', 'device',
   '{"field":"management_ip","pattern":"^(\\\\d{1,3}\\\\.){3}\\\\d{1,3}$"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0),
  ('cabinet_dc_consistency', '机柜与机房归属一致', 'cross_source', 'cabinet',
   '{"field":"datacenter_code"}', 1.00, 1, NOW(), NOW(), 'system', 'system', 0);

-- 数据字典：设备状态
INSERT IGNORE INTO dg_data_dict
  (domain_code, dict_code, dict_name, status, remark,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('device', 'device_status', '设备状态', 1, '设备生命周期状态', NOW(), NOW(), 'system', 'system', 0);

INSERT IGNORE INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
SELECT id, 'in_use', '在用', 10, 1, NOW(), NOW(), 'system', 'system', 0
FROM dg_data_dict WHERE dict_code = 'device_status' AND deleted = 0;

INSERT IGNORE INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
SELECT id, 'idle', '空闲', 20, 1, NOW(), NOW(), 'system', 'system', 0
FROM dg_data_dict WHERE dict_code = 'device_status' AND deleted = 0;

INSERT IGNORE INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
SELECT id, 'maintenance', '维护中', 30, 1, NOW(), NOW(), 'system', 'system', 0
FROM dg_data_dict WHERE dict_code = 'device_status' AND deleted = 0;

INSERT IGNORE INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status, create_time, update_time, create_by, update_by, deleted)
SELECT id, 'retired', '已退役', 40, 1, NOW(), NOW(), 'system', 'system', 0
FROM dg_data_dict WHERE dict_code = 'device_status' AND deleted = 0;

-- 值域标准：设备状态
INSERT IGNORE INTO dg_value_range
  (range_code, range_name, target_entity, target_field, range_type, enum_values,
   min_value, max_value, status, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('device_status_enum', '设备状态枚举', 'device', 'status', 'enum',
   '["in_use","idle","maintenance","retired"]', NULL, NULL, 1, NOW(), NOW(), 'system', 'system', 0);
