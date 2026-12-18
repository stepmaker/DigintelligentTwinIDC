-- ============================================================================
-- 演示数据源本机联调开关（可重复执行）
-- 版本：003_seed_demo_allow_loopback
--
-- 演示源指向 127.0.0.1；HTTP 适配器默认禁止回环地址，
-- 这里仅对 demo_http_* 数据源显式打开 allowLoopback，生产数据源不受影响。
-- ============================================================================

UPDATE ops_collect_source
   SET config_json = JSON_SET(COALESCE(config_json, JSON_OBJECT()), '$.allowLoopback', TRUE),
       update_time = NOW()
 WHERE source_code LIKE 'demo\_http\_%' AND deleted = 0;
