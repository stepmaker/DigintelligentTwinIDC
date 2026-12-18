-- ============================================================================
-- 演示采集任务种子（可重复执行）
-- 版本：008_seed_demo_tasks
--
-- 背景：002_seed_demo 只创建了数据源与指标模板，未创建采集任务；
--       调度器按 ops_collect_task 轮询，无任务则不会产生指标。
-- 说明：依赖 scripts/demo-metrics.js 提供的本机 /metrics 接口（9101/9102/9103）。
--       采集间隔 1 分钟，用于本地持续积累指标历史（I0 前置：指标历史）。
-- ============================================================================

INSERT IGNORE INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes,
   timeout_ms, retry_times, status, next_run_at,
   create_time, update_time, create_by, update_by, deleted)
SELECT 'demo_task_device_01', '演示-设备指标采集', s.id, 'http', 1,
       JSON_ARRAY('cpu_usage', 'memory_usage'),
       10000, 1, 1, NOW(), NOW(), NOW(), 'system', 'system', 0
  FROM ops_collect_source s
 WHERE s.source_code = 'demo_http_device_01' AND s.deleted = 0;

INSERT IGNORE INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes,
   timeout_ms, retry_times, status, next_run_at,
   create_time, update_time, create_by, update_by, deleted)
SELECT 'demo_task_donghuan_01', '演示-动环指标采集', s.id, 'http', 1,
       JSON_ARRAY('temperature', 'humidity'),
       10000, 1, 1, NOW(), NOW(), NOW(), 'system', 'system', 0
  FROM ops_collect_source s
 WHERE s.source_code = 'demo_http_donghuan_01' AND s.deleted = 0;

INSERT IGNORE INTO ops_collect_task
  (task_code, task_name, source_id, adapter, interval_min, metric_codes,
   timeout_ms, retry_times, status, next_run_at,
   create_time, update_time, create_by, update_by, deleted)
SELECT 'demo_task_network_01', '演示-网络指标采集', s.id, 'http', 1,
       JSON_ARRAY('port_in_octets', 'port_out_octets'),
       10000, 1, 1, NOW(), NOW(), NOW(), 'system', 'system', 0
  FROM ops_collect_source s
 WHERE s.source_code = 'demo_http_network_01' AND s.deleted = 0;
