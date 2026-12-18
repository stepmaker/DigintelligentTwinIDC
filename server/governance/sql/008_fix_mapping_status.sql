-- ============================================================================
-- S4 iTop ↔ 3D 孪生模型映射 · 状态口径修正
-- 版本：008_fix_mapping_status
--
-- 问题：iTop status 为生命周期枚举（stock/implementation/production/obsolete），
--       与治理字典 device_status（in_use/idle/maintenance/retired）口径不一致。
-- 修正：
--   1. server / network_device 的 status 映射改用 transform=itop_status 归一化：
--        stock→idle，implementation/production→in_use，obsolete→retired
--   2. cabinet 的 status 映射移除：iTop Rack.status 为生命周期，
--      而 cabinet_status 字典是健康状态（normal/warning/error/offline），
--      二者语义不同，不做错误映射。
--
-- 脚本可重复执行（带条件过滤）。
-- ============================================================================

UPDATE dg_model_mapping
   SET transform = 'itop_status',
       update_time = NOW(),
       update_by = 'system'
 WHERE version = 1
   AND deleted = 0
   AND local_field = 'status'
   AND itop_class IN ('Server', 'NetworkDevice')
   AND (transform IS NULL OR transform <> 'itop_status');

UPDATE dg_model_mapping
   SET deleted = 1,
       status = 0,
       update_time = NOW(),
       update_by = 'system'
 WHERE version = 1
   AND deleted = 0
   AND local_field = 'status'
   AND itop_class = 'Rack';
