-- ============================================================================
-- S4 iTop ↔ 3D 孪生模型映射 · v1 基线（字段映射）
-- 版本：007_seed_mapping
--
-- 覆盖三个已接入采集的 iTop 类，映射目标为 dg_asset（3D 孪生模型基线）：
--   Rack          → entity_code = cabinet
--   Server        → entity_code = server
--   NetworkDevice → entity_code = network_device
--
-- 一致性约束：
--   1. entity_code 必须存在于 dg_entity_model，且其 itop_class 与本表 itop_class 一致
--      （modeling.js POST /mappings 已加校验）
--   2. local_field ∈ mapper.LOCAL_FIELDS；data_type 必须与字段声明类型一致
--   3. transform ∈ none|trim|upper|lower
--   4. iTop 字段必须是类真实字段：external_id / dc_external_id / cabinet_external_id /
--      name / serialnumber / status
--      （managementip 为前向兼容占位：iTop 原生无该字段，当前采集值为空）
--
-- 脚本可重复执行：按 (entity_code, local_field, itop_class, version=1) 做 NOT EXISTS 保护。
-- ============================================================================

INSERT INTO dg_model_mapping
  (entity_code, local_field, itop_class, itop_field,
   data_type, required, transform, version, status,
   create_time, update_time, create_by, update_by, deleted)
SELECT v.entity_code, v.local_field, v.itop_class, v.itop_field,
       v.data_type, v.required, v.transform, 1, 1,
       NOW(), NOW(), 'system', 'system', 0
  FROM (
            -- Rack → cabinet
            SELECT 'cabinet' AS entity_code, 'entity_code' AS local_field, 'Rack' AS itop_class,
                   'external_id' AS itop_field, 'string' AS data_type, 1 AS required, 'trim' AS transform
  UNION ALL SELECT 'cabinet', 'entity_type', 'Rack', 'external_id', 'string', 1, 'trim'
  UNION ALL SELECT 'cabinet', 'asset_code', 'Rack', 'external_id', 'string', 1, 'trim'
  UNION ALL SELECT 'cabinet', 'asset_name', 'Rack', 'name', 'string', 1, 'trim'
  UNION ALL SELECT 'cabinet', 'datacenter_code', 'Rack', 'dc_external_id', 'string', 0, 'trim'
  UNION ALL SELECT 'cabinet', 'cabinet_code', 'Rack', 'external_id', 'string', 1, 'trim'
  UNION ALL SELECT 'cabinet', 'status', 'Rack', 'status', 'string', 0, 'trim'
            -- Server → server
  UNION ALL SELECT 'server', 'entity_code', 'Server', 'external_id', 'string', 1, 'trim'
  UNION ALL SELECT 'server', 'entity_type', 'Server', 'external_id', 'string', 1, 'trim'
  UNION ALL SELECT 'server', 'asset_code', 'Server', 'external_id', 'string', 1, 'trim'
  UNION ALL SELECT 'server', 'asset_name', 'Server', 'name', 'string', 1, 'trim'
  UNION ALL SELECT 'server', 'serial_number', 'Server', 'serialnumber', 'string', 0, 'trim'
  UNION ALL SELECT 'server', 'management_ip', 'Server', 'managementip', 'string', 0, 'trim'
  UNION ALL SELECT 'server', 'cabinet_code', 'Server', 'cabinet_external_id', 'string', 0, 'trim'
  UNION ALL SELECT 'server', 'status', 'Server', 'status', 'string', 0, 'trim'
            -- NetworkDevice → network_device
  UNION ALL SELECT 'network_device', 'entity_code', 'NetworkDevice', 'external_id', 'string', 1, 'trim'
  UNION ALL SELECT 'network_device', 'entity_type', 'NetworkDevice', 'external_id', 'string', 1, 'trim'
  UNION ALL SELECT 'network_device', 'asset_code', 'NetworkDevice', 'external_id', 'string', 1, 'trim'
  UNION ALL SELECT 'network_device', 'asset_name', 'NetworkDevice', 'name', 'string', 1, 'trim'
  UNION ALL SELECT 'network_device', 'serial_number', 'NetworkDevice', 'serialnumber', 'string', 0, 'trim'
  UNION ALL SELECT 'network_device', 'management_ip', 'NetworkDevice', 'managementip', 'string', 0, 'trim'
  UNION ALL SELECT 'network_device', 'cabinet_code', 'NetworkDevice', 'cabinet_external_id', 'string', 0, 'trim'
  UNION ALL SELECT 'network_device', 'status', 'NetworkDevice', 'status', 'string', 0, 'trim'
       ) v
  JOIN dg_entity_model e
    ON e.entity_code = v.entity_code AND e.deleted = 0
 WHERE (e.itop_class IS NULL OR e.itop_class = v.itop_class)
   AND NOT EXISTS (
         SELECT 1 FROM dg_model_mapping m
          WHERE m.entity_code = v.entity_code
            AND m.local_field = v.local_field
            AND m.itop_class = v.itop_class
            AND m.version = 1
       );
