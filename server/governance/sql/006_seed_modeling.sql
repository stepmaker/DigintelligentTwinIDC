-- ============================================================================
-- S4 数据建模 · 实体模型 / 关系模型种子（机房 / 机柜 / 设备 / 网络）
-- 版本：006_seed_modeling
--
-- 一致性约束（与代码保持同步）：
--   1. entity_code 必须与采集端 CLASS_META 的 entityCode 一致：
--        cabinet        ← iTop Rack
--        server         ← iTop Server
--        network_device ← iTop NetworkDevice
--      （见 server/governance/engines/collector.js CLASS_META）
--   2. entity_code 与 dg_asset.entity_type 的取值域 datacenter/cabinet/device 保持一致：
--        datacenter → 机房；cabinet → 机柜；server/network_device → 设备（device）
--   3. itop_class 必须是 iTop 实际类名：Datacenter / Rack / Server / NetworkDevice /
--      PhysicalInterface / lnkConnectableCIToNetworkDevice
--   4. relation_type ∈ contains|connects|depends|deployed|links|references（mapper.RELATION_TYPES）
--   5. parent_entity / child_entity 必须先存在于 dg_entity_model
--
-- 脚本可重复执行：实体按 entity_code、关系按 relation_code 做 NOT EXISTS 保护。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. 实体模型
-- ---------------------------------------------------------------------------
INSERT INTO dg_entity_model
  (entity_code, entity_name, itop_class, description, status,
   create_time, update_time, create_by, update_by, deleted)
SELECT v.entity_code, v.entity_name, v.itop_class, v.description, 1,
       NOW(), NOW(), 'system', 'system', 0
  FROM (
            SELECT 'datacenter' AS entity_code, '机房' AS entity_name,
                   'Datacenter' AS itop_class,
                   '数据中心/机房，顶层物理单元；对应 iTop Datacenter(Location)。' AS description
  UNION ALL SELECT 'cabinet', '机柜', 'Rack',
                   '机柜，隶属机房；对应 iTop Rack，采集端 entity_code=cabinet。'
  UNION ALL SELECT 'server', '服务器', 'Server',
                   '服务器设备，部署于机柜；对应 iTop Server，采集端 entity_code=server。'
  UNION ALL SELECT 'network_device', '网络设备', 'NetworkDevice',
                   '交换机/路由器/防火墙等网络设备；对应 iTop NetworkDevice，采集端 entity_code=network_device。'
  UNION ALL SELECT 'port', '端口', 'PhysicalInterface',
                   '设备物理端口，承载连接与链路；对应 iTop PhysicalInterface。'
  UNION ALL SELECT 'connection', '连接', 'lnkConnectableCIToNetworkDevice',
                   '设备/端口之间的物理连接关系；对应 iTop lnkConnectableCIToNetworkDevice。'
       ) v
 WHERE NOT EXISTS (
         SELECT 1 FROM dg_entity_model e
          WHERE e.entity_code = v.entity_code AND e.deleted = 0
       );

-- ---------------------------------------------------------------------------
-- 2. 关系模型（父实体 → 子实体）
-- ---------------------------------------------------------------------------
INSERT INTO dg_relation_model
  (relation_code, relation_name, parent_entity, child_entity, relation_type,
   create_time, update_time, create_by, update_by, deleted)
SELECT v.relation_code, v.relation_name, v.parent_entity, v.child_entity, v.relation_type,
       NOW(), NOW(), 'system', 'system', 0
  FROM (
            SELECT 'datacenter_contains_cabinet' AS relation_code, '机房包含机柜' AS relation_name,
                   'datacenter' AS parent_entity, 'cabinet' AS child_entity, 'contains' AS relation_type
  UNION ALL SELECT 'cabinet_contains_server', '机柜包含服务器', 'cabinet', 'server', 'contains'
  UNION ALL SELECT 'cabinet_contains_network_device', '机柜包含网络设备', 'cabinet', 'network_device', 'contains'
  UNION ALL SELECT 'server_contains_port', '服务器包含端口', 'server', 'port', 'contains'
  UNION ALL SELECT 'network_device_contains_port', '网络设备包含端口', 'network_device', 'port', 'contains'
  UNION ALL SELECT 'port_connects_port', '端口互连', 'port', 'port', 'connects'
  UNION ALL SELECT 'connection_links_port', '连接关联端口', 'connection', 'port', 'links'
  UNION ALL SELECT 'server_depends_network_device', '服务器依赖网络设备', 'server', 'network_device', 'depends'
       ) v
  JOIN dg_entity_model p
    ON p.entity_code = v.parent_entity AND p.deleted = 0
  JOIN dg_entity_model c
    ON c.entity_code = v.child_entity AND c.deleted = 0
 WHERE NOT EXISTS (
         SELECT 1 FROM dg_relation_model r
          WHERE r.relation_code = v.relation_code AND r.deleted = 0
       );
