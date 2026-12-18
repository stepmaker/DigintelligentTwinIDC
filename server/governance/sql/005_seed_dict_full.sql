-- ============================================================================
-- S1 数据标准 · 数据字典全量种子（机房 / 机柜 / 设备 / 网络 / 电力）
-- 版本：005_seed_dict_full
--
-- 一致性约束（与代码保持同步，新增枚举时必须同步修改本文件）：
--   dg_data_dict.domain_code  ∈ {datacenter, cabinet, device, network, power}
--                              （对齐 src/services/governance/standard.ts DOMAIN_OPTIONS）
--   dg_dict_item.item_value   = 前端 types/idc.d.ts 中的枚举字面量
--   dg_value_range.enum_values = 对应字典的启用项 item_value（同一口径，供质量校验复用）
--
-- 脚本可重复执行：全部使用 NOT EXISTS 保护，不产生重复数据。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. 既有 device_status 语义收敛为「设备生命周期状态」（与设备运行状态区分）
-- ---------------------------------------------------------------------------
UPDATE dg_data_dict
   SET dict_name = '设备生命周期状态',
       remark = '资产生命周期状态（归一化）；与值域 device_status_enum 一致',
       update_time = NOW(),
       update_by = 'system'
 WHERE domain_code = 'device' AND dict_code = 'device_status' AND deleted = 0
   AND dict_name <> '设备生命周期状态';

-- ---------------------------------------------------------------------------
-- 1. 字典定义
-- ---------------------------------------------------------------------------
INSERT INTO dg_data_dict
  (domain_code, dict_code, dict_name, status, remark,
   create_time, update_time, create_by, update_by, deleted)
SELECT v.domain_code, v.dict_code, v.dict_name, 1, v.remark,
       NOW(), NOW(), 'system', 'system', 0
  FROM (
            SELECT 'datacenter' AS domain_code, 'datacenter_status' AS dict_code,
                   '机房运行状态' AS dict_name,
                   '对齐 Datacenter.status：active/maintenance/offline' AS remark
  UNION ALL SELECT 'datacenter', 'datacenter_zone_type',
                   '机房区域类型', '对齐 DatacenterLayoutZoneItem.type'
  UNION ALL SELECT 'datacenter', 'datacenter_facility_type',
                   '机房设施类型', '对齐 DatacenterLayoutFacilityItem.type'
  UNION ALL SELECT 'cabinet', 'cabinet_status',
                   '机柜状态', '对齐 Cabinet.status：normal/warning/error/offline'
  UNION ALL SELECT 'device', 'device_runtime_status',
                   '设备运行状态', '设备监控/运行态；与生命周期状态区分'
  UNION ALL SELECT 'device', 'device_category',
                   '设备类型', '对齐 DeviceTemplate.category'
  UNION ALL SELECT 'device', 'itop_lifecycle_status',
                   'iTop 生命周期状态（源）',
                   '源系统枚举；归一映射：stock→idle，implementation/production→in_use，obsolete→retired'
  UNION ALL SELECT 'network', 'port_status',
                   '端口状态', '对齐 Port.status：up/down/disabled/error'
  UNION ALL SELECT 'network', 'port_link_status',
                   '端口连接状态', '对齐 Port.linkStatus：connected/disconnected'
  UNION ALL SELECT 'network', 'port_type',
                   '端口类型', '对齐 PortGroup.portType'
  UNION ALL SELECT 'network', 'port_speed',
                   '端口速率', '对齐 PortGroup.speed'
  UNION ALL SELECT 'network', 'connection_status',
                   '连接状态', '对齐 Connection.status：active/inactive/faulty'
  UNION ALL SELECT 'network', 'connection_type',
                   '连接类型', '对齐 Connection.connectionType'
  UNION ALL SELECT 'network', 'cable_type',
                   '线缆类型', '对齐 Connection.cableType'
  UNION ALL SELECT 'power', 'power_node_type',
                   '电力节点类型', '对齐电源拓扑节点：utility/ups/pdu/device'
  UNION ALL SELECT 'power', 'power_link_status',
                   '电力链路状态', '对齐 Power 拓扑链路：active/inactive/fault'
  UNION ALL SELECT 'power', 'power_path',
                   '供电回路', 'A/B 双路供电标识'
  UNION ALL SELECT 'power', 'power_status',
                   '电力设备状态', '对齐 Power 设备状态：online/offline/warning'
       ) v
 WHERE NOT EXISTS (
         SELECT 1 FROM dg_data_dict d
          WHERE d.domain_code = v.domain_code
            AND d.dict_code = v.dict_code
            AND d.deleted = 0
       );

-- ---------------------------------------------------------------------------
-- 2. 字典项（item_value 必须与前端枚举字面量完全一致）
-- ---------------------------------------------------------------------------
INSERT INTO dg_dict_item
  (dict_id, item_value, item_label, sort_no, status,
   create_time, update_time, create_by, update_by, deleted)
SELECT d.id, v.item_value, v.item_label, v.sort_no, 1,
       NOW(), NOW(), 'system', 'system', 0
  FROM (
            -- 机房运行状态
            SELECT 'datacenter' AS domain_code, 'datacenter_status' AS dict_code, 'active' AS item_value, '运行中' AS item_label, 10 AS sort_no
  UNION ALL SELECT 'datacenter', 'datacenter_status', 'maintenance', '维护中', 20
  UNION ALL SELECT 'datacenter', 'datacenter_status', 'offline', '已下线', 30
            -- 机房区域类型
  UNION ALL SELECT 'datacenter', 'datacenter_zone_type', 'zone', '普通区域', 10
  UNION ALL SELECT 'datacenter', 'datacenter_zone_type', 'hot_aisle', '热通道', 20
  UNION ALL SELECT 'datacenter', 'datacenter_zone_type', 'cold_aisle', '冷通道', 30
  UNION ALL SELECT 'datacenter', 'datacenter_zone_type', 'restricted', '限制区域', 40
  UNION ALL SELECT 'datacenter', 'datacenter_zone_type', 'other', '其他', 90
            -- 机房设施类型
  UNION ALL SELECT 'datacenter', 'datacenter_facility_type', 'ups', 'UPS', 10
  UNION ALL SELECT 'datacenter', 'datacenter_facility_type', 'crac', '精密空调', 20
  UNION ALL SELECT 'datacenter', 'datacenter_facility_type', 'pdu', '配电单元', 30
  UNION ALL SELECT 'datacenter', 'datacenter_facility_type', 'sensor', '传感器', 40
  UNION ALL SELECT 'datacenter', 'datacenter_facility_type', 'door', '门禁', 50
  UNION ALL SELECT 'datacenter', 'datacenter_facility_type', 'camera', '摄像头', 60
  UNION ALL SELECT 'datacenter', 'datacenter_facility_type', 'fire_extinguisher', '消防设施', 70
  UNION ALL SELECT 'datacenter', 'datacenter_facility_type', 'other', '其他', 90
            -- 机柜状态
  UNION ALL SELECT 'cabinet', 'cabinet_status', 'normal', '正常', 10
  UNION ALL SELECT 'cabinet', 'cabinet_status', 'warning', '告警', 20
  UNION ALL SELECT 'cabinet', 'cabinet_status', 'error', '故障', 30
  UNION ALL SELECT 'cabinet', 'cabinet_status', 'offline', '已下线', 40
            -- 设备生命周期状态（收敛 002 的历史数据）
  UNION ALL SELECT 'device', 'device_status', 'in_use', '在用', 10
  UNION ALL SELECT 'device', 'device_status', 'idle', '空闲', 20
  UNION ALL SELECT 'device', 'device_status', 'maintenance', '维护中', 30
  UNION ALL SELECT 'device', 'device_status', 'retired', '已退役', 40
            -- 设备运行状态
  UNION ALL SELECT 'device', 'device_runtime_status', 'online', '在线', 10
  UNION ALL SELECT 'device', 'device_runtime_status', 'offline', '离线', 20
  UNION ALL SELECT 'device', 'device_runtime_status', 'warning', '告警', 30
  UNION ALL SELECT 'device', 'device_runtime_status', 'error', '故障', 40
  UNION ALL SELECT 'device', 'device_runtime_status', 'maintenance', '维护中', 50
            -- 设备类型
  UNION ALL SELECT 'device', 'device_category', 'switch', '交换机', 10
  UNION ALL SELECT 'device', 'device_category', 'router', '路由器', 20
  UNION ALL SELECT 'device', 'device_category', 'server', '服务器', 30
  UNION ALL SELECT 'device', 'device_category', 'storage', '存储', 40
  UNION ALL SELECT 'device', 'device_category', 'firewall', '防火墙', 50
  UNION ALL SELECT 'device', 'device_category', 'loadbalancer', '负载均衡', 60
  UNION ALL SELECT 'device', 'device_category', 'other', '其他', 90
            -- iTop 生命周期状态（源）
  UNION ALL SELECT 'device', 'itop_lifecycle_status', 'stock', '库存', 10
  UNION ALL SELECT 'device', 'itop_lifecycle_status', 'implementation', '实施中', 20
  UNION ALL SELECT 'device', 'itop_lifecycle_status', 'production', '生产中', 30
  UNION ALL SELECT 'device', 'itop_lifecycle_status', 'obsolete', '已淘汰', 40
            -- 端口状态
  UNION ALL SELECT 'network', 'port_status', 'up', '启用', 10
  UNION ALL SELECT 'network', 'port_status', 'down', '关闭', 20
  UNION ALL SELECT 'network', 'port_status', 'disabled', '禁用', 30
  UNION ALL SELECT 'network', 'port_status', 'error', '错误', 40
            -- 端口连接状态
  UNION ALL SELECT 'network', 'port_link_status', 'connected', '已连接', 10
  UNION ALL SELECT 'network', 'port_link_status', 'disconnected', '未连接', 20
            -- 端口类型
  UNION ALL SELECT 'network', 'port_type', 'RJ45', 'RJ45 电口', 10
  UNION ALL SELECT 'network', 'port_type', 'SFP', 'SFP 光口', 20
  UNION ALL SELECT 'network', 'port_type', 'SFP+', 'SFP+ 万兆光口', 30
  UNION ALL SELECT 'network', 'port_type', 'QSFP+', 'QSFP+ 40G 光口', 40
  UNION ALL SELECT 'network', 'port_type', 'QSFP28', 'QSFP28 100G 光口', 50
  UNION ALL SELECT 'network', 'port_type', 'FC', 'FC 光纤通道', 60
  UNION ALL SELECT 'network', 'port_type', 'USB', 'USB', 70
  UNION ALL SELECT 'network', 'port_type', 'Console', 'Console 管理口', 80
  UNION ALL SELECT 'network', 'port_type', 'Power', '电源口', 90
            -- 端口速率
  UNION ALL SELECT 'network', 'port_speed', '100M', '百兆', 10
  UNION ALL SELECT 'network', 'port_speed', '1G', '千兆', 20
  UNION ALL SELECT 'network', 'port_speed', '10G', '万兆', 30
  UNION ALL SELECT 'network', 'port_speed', '25G', '25G', 40
  UNION ALL SELECT 'network', 'port_speed', '40G', '40G', 50
  UNION ALL SELECT 'network', 'port_speed', '100G', '100G', 60
  UNION ALL SELECT 'network', 'port_speed', 'N/A', '不适用', 90
            -- 连接状态
  UNION ALL SELECT 'network', 'connection_status', 'active', '正常', 10
  UNION ALL SELECT 'network', 'connection_status', 'inactive', '断开', 20
  UNION ALL SELECT 'network', 'connection_status', 'faulty', '故障', 30
            -- 连接类型
  UNION ALL SELECT 'network', 'connection_type', 'network', '网络', 10
  UNION ALL SELECT 'network', 'connection_type', 'power', '电力', 20
  UNION ALL SELECT 'network', 'connection_type', 'management', '管理', 30
  UNION ALL SELECT 'network', 'connection_type', 'storage', '存储', 40
  UNION ALL SELECT 'network', 'connection_type', 'stack', '堆叠', 50
            -- 线缆类型
  UNION ALL SELECT 'network', 'cable_type', 'Cat5e', '超五类双绞线', 10
  UNION ALL SELECT 'network', 'cable_type', 'Cat6', '六类双绞线', 20
  UNION ALL SELECT 'network', 'cable_type', 'Cat6a', '超六类双绞线', 30
  UNION ALL SELECT 'network', 'cable_type', 'Cat7', '七类双绞线', 40
  UNION ALL SELECT 'network', 'cable_type', 'SingleModeFiber', '单模光纤', 50
  UNION ALL SELECT 'network', 'cable_type', 'MultiModeFiber', '多模光纤', 60
  UNION ALL SELECT 'network', 'cable_type', 'DAC', '直连铜缆', 70
  UNION ALL SELECT 'network', 'cable_type', 'AOC', '有源光缆', 80
  UNION ALL SELECT 'network', 'cable_type', 'PowerCable', '电源线', 90
            -- 电力节点类型
  UNION ALL SELECT 'power', 'power_node_type', 'utility', '市电', 10
  UNION ALL SELECT 'power', 'power_node_type', 'ups', 'UPS', 20
  UNION ALL SELECT 'power', 'power_node_type', 'pdu', 'PDU', 30
  UNION ALL SELECT 'power', 'power_node_type', 'device', '设备', 40
            -- 电力链路状态
  UNION ALL SELECT 'power', 'power_link_status', 'active', '正常', 10
  UNION ALL SELECT 'power', 'power_link_status', 'inactive', '断开', 20
  UNION ALL SELECT 'power', 'power_link_status', 'fault', '故障', 30
            -- 供电回路
  UNION ALL SELECT 'power', 'power_path', 'A', 'A 路', 10
  UNION ALL SELECT 'power', 'power_path', 'B', 'B 路', 20
            -- 电力设备状态
  UNION ALL SELECT 'power', 'power_status', 'online', '在线', 10
  UNION ALL SELECT 'power', 'power_status', 'offline', '离线', 20
  UNION ALL SELECT 'power', 'power_status', 'warning', '告警', 30
       ) v
  JOIN dg_data_dict d
    ON d.domain_code = v.domain_code
   AND d.dict_code = v.dict_code
   AND d.deleted = 0
 WHERE NOT EXISTS (
         SELECT 1 FROM dg_dict_item i
          WHERE i.dict_id = d.id
            AND i.item_value = v.item_value
            AND i.deleted = 0
       );

-- ---------------------------------------------------------------------------
-- 3. 值域标准（枚举值与同名字典项保持同一口径）
-- ---------------------------------------------------------------------------
INSERT INTO dg_value_range
  (range_code, range_name, target_entity, target_field, range_type, enum_values,
   min_value, max_value, status, create_time, update_time, create_by, update_by, deleted)
SELECT v.range_code, v.range_name, v.target_entity, v.target_field, 'enum', v.enum_values,
       NULL, NULL, 1, NOW(), NOW(), 'system', 'system', 0
  FROM (
            SELECT 'datacenter_status_enum' AS range_code, '机房运行状态枚举' AS range_name,
                   'datacenter' AS target_entity, 'status' AS target_field,
                   '["active","maintenance","offline"]' AS enum_values
  UNION ALL SELECT 'datacenter_zone_type_enum', '机房区域类型枚举', 'datacenter', 'zone_type',
                   '["zone","hot_aisle","cold_aisle","restricted","other"]'
  UNION ALL SELECT 'datacenter_facility_type_enum', '机房设施类型枚举', 'datacenter', 'facility_type',
                   '["ups","crac","pdu","sensor","door","camera","fire_extinguisher","other"]'
  UNION ALL SELECT 'cabinet_status_enum', '机柜状态枚举', 'cabinet', 'status',
                   '["normal","warning","error","offline"]'
  UNION ALL SELECT 'device_runtime_status_enum', '设备运行状态枚举', 'device', 'runtime_status',
                   '["online","offline","warning","error","maintenance"]'
  UNION ALL SELECT 'device_category_enum', '设备类型枚举', 'device', 'category',
                   '["switch","router","server","storage","firewall","loadbalancer","other"]'
  UNION ALL SELECT 'itop_lifecycle_status_enum', 'iTop 生命周期状态枚举', 'device', 'source_status',
                   '["stock","implementation","production","obsolete"]'
  UNION ALL SELECT 'port_status_enum', '端口状态枚举', 'port', 'status',
                   '["up","down","disabled","error"]'
  UNION ALL SELECT 'port_link_status_enum', '端口连接状态枚举', 'port', 'link_status',
                   '["connected","disconnected"]'
  UNION ALL SELECT 'port_type_enum', '端口类型枚举', 'port', 'port_type',
                   '["RJ45","SFP","SFP+","QSFP+","QSFP28","FC","USB","Console","Power"]'
  UNION ALL SELECT 'port_speed_enum', '端口速率枚举', 'port', 'speed',
                   '["100M","1G","10G","25G","40G","100G","N/A"]'
  UNION ALL SELECT 'connection_status_enum', '连接状态枚举', 'connection', 'status',
                   '["active","inactive","faulty"]'
  UNION ALL SELECT 'connection_type_enum', '连接类型枚举', 'connection', 'connection_type',
                   '["network","power","management","storage","stack"]'
  UNION ALL SELECT 'cable_type_enum', '线缆类型枚举', 'connection', 'cable_type',
                   '["Cat5e","Cat6","Cat6a","Cat7","SingleModeFiber","MultiModeFiber","DAC","AOC","PowerCable"]'
  UNION ALL SELECT 'power_node_type_enum', '电力节点类型枚举', 'power', 'node_type',
                   '["utility","ups","pdu","device"]'
  UNION ALL SELECT 'power_link_status_enum', '电力链路状态枚举', 'power', 'link_status',
                   '["active","inactive","fault"]'
  UNION ALL SELECT 'power_path_enum', '供电回路枚举', 'power', 'path',
                   '["A","B"]'
  UNION ALL SELECT 'power_status_enum', '电力设备状态枚举', 'power', 'status',
                   '["online","offline","warning"]'
       ) v
 WHERE NOT EXISTS (
         SELECT 1 FROM dg_value_range r
          WHERE r.range_code = v.range_code AND r.deleted = 0
       );

-- ---------------------------------------------------------------------------
-- 4. 编码规范（补齐字典中可编码字段的格式约束）
-- ---------------------------------------------------------------------------
INSERT INTO dg_code_spec
  (spec_code, spec_name, target_entity, target_field, regex, prefix,
   min_len, max_len, example, status,
   create_time, update_time, create_by, update_by, deleted)
SELECT v.spec_code, v.spec_name, v.target_entity, v.target_field, v.regex, v.prefix,
       v.min_len, v.max_len, v.example, 1,
       NOW(), NOW(), 'system', 'system', 0
  FROM (
            SELECT 'asset_code' AS spec_code, '设备资产编码' AS spec_name,
                   'device' AS target_entity, 'asset_code' AS target_field,
                   '^[A-Z][A-Z0-9-]{2,63}$' AS regex, NULL AS prefix,
                   3 AS min_len, 64 AS max_len, 'BJ-NET-SW-001' AS example
  UNION ALL SELECT 'port_number', '端口编号', 'port', 'port_number',
                   '^[A-Za-z]{1,6}\\d+(/\\d+)*$', NULL, 3, 32, 'GE1/0/1'
  UNION ALL SELECT 'cable_number', '线缆编号', 'connection', 'cable_number',
                   '^[A-Z][A-Z0-9-]{2,63}$', NULL, 3, 64, 'BJ-FIBER-001'
  UNION ALL SELECT 'location_name', '机房名称', 'datacenter', 'name',
                   '^[\\u4e00-\\u9fa5A-Za-z0-9()（）\\-_ ]{2,64}$', NULL, 2, 64, '北京亦庄机房'
       ) v
 WHERE NOT EXISTS (
         SELECT 1 FROM dg_code_spec s
          WHERE s.spec_code = v.spec_code AND s.deleted = 0
       );
