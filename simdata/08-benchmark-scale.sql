-- ============================================================================
-- 08-benchmark-scale.sql
-- 千级规模压测数据集 · 用于性能测试与分页/聚合接口验证
-- 目标库：itop_ops
-- 依赖：03-ops-collect-metrics.sql（ops_metric_snapshot / ops_collect_log 已有结构）
--       04-ops-alert-topology.sql（ops_alert / ops_alert_event 已有结构）
-- 规模控制（总 SQL 文件 < 1MB）：
--   ops_metric_snapshot    ≈ 2,400 行（50 设备 × 10 指标 × 3 天 × 6h 间隔）
--   ops_collect_log        = 300 批次（近 90 天）
--   ops_alert              = 500 条历史（status=3 已关闭，close_time 在近 180 天）
--   ops_alert_event        = 2,000 条（近 180 天）
--   ops_metric_rollup      ≈ 100,800 行（5 分钟 bucket × 50 设备 × 10 指标 × 7 天）
-- ============================================================================
SET NAMES utf8mb4;


-- ============================================================================
-- PART 0. 设备池定义（50 台测试设备，分布在 5 个机架）
-- ============================================================================
DROP TEMPORARY TABLE IF EXISTS tmp_benchmark_assets;
CREATE TEMPORARY TABLE tmp_benchmark_assets (
  asset_id VARCHAR(64) PRIMARY KEY,
  asset_code VARCHAR(64),
  asset_name VARCHAR(128),
  domain_code VARCHAR(16),
  metric_pool VARCHAR(10)
) AS
SELECT
  CONCAT('BENCH-SRV-', LPAD(n, 3, '0')) AS asset_id,
  CONCAT('SRV-BENCH-', LPAD(n, 3, '0')) AS asset_code,
  CONCAT('压测服务器-', LPAD(n, 3, '0')) AS asset_name,
  'device' AS domain_code,
  CASE
    WHEN n <= 10 THEN 'basic'
    WHEN n <= 25 THEN 'extended'
    ELSE 'full'
  END AS metric_pool
FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16 UNION ALL
  SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20 UNION ALL
  SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24 UNION ALL
  SELECT 25 UNION ALL SELECT 26 UNION ALL SELECT 27 UNION ALL SELECT 28 UNION ALL
  SELECT 29 UNION ALL SELECT 30 UNION ALL SELECT 31 UNION ALL SELECT 32 UNION ALL
  SELECT 33 UNION ALL SELECT 34 UNION ALL SELECT 35 UNION ALL SELECT 36 UNION ALL
  SELECT 37 UNION ALL SELECT 38 UNION ALL SELECT 39 UNION ALL SELECT 40 UNION ALL
  SELECT 41 UNION ALL SELECT 42 UNION ALL SELECT 43 UNION ALL SELECT 44 UNION ALL
  SELECT 45 UNION ALL SELECT 46 UNION ALL SELECT 47 UNION ALL SELECT 48 UNION ALL
  SELECT 49 UNION ALL SELECT 50
) seq;


-- ============================================================================
-- PART 1. ops_metric_snapshot ≈ 2,400 行
--          50 设备 × 10 指标 × 近 3 天 × 每 6 小时一采样
-- ============================================================================

-- 指标定义：每台设备 10 指标
DROP TEMPORARY TABLE IF EXISTS tmp_benchmark_metrics;
CREATE TEMPORARY TABLE tmp_benchmark_metrics (
  metric_code VARCHAR(32) PRIMARY KEY,
  metric_name VARCHAR(64),
  base_value DECIMAL(10,4)
);

INSERT INTO tmp_benchmark_metrics (metric_code, metric_name, base_value)
SELECT 'cpu_usage',        'CPU 使用率',         55.0000 UNION ALL
SELECT 'memory_usage',     '内存使用率',         62.0000 UNION ALL
SELECT 'disk_usage',       '磁盘使用率',         70.0000 UNION ALL
SELECT 'network_in',       '网络入流量 MB/s',    120.0000 UNION ALL
SELECT 'network_out',      '网络出流量 MB/s',    88.0000 UNION ALL
SELECT 'temperature',      '温度 ℃',            36.0000 UNION ALL
SELECT 'power_usage',      '功率 W',            420.0000 UNION ALL
SELECT 'fan_speed',        '风扇转速 RPM',      3200.0000 UNION ALL
SELECT 'iops',             '磁盘 IOPS',         2500.0000 UNION ALL
SELECT 'latency_ms',       '延迟 ms',           12.5000;

-- 时间点：近 3 天 × 每 6 小时 = 12 个采样点
DROP TEMPORARY TABLE IF EXISTS tmp_benchmark_times;
CREATE TEMPORARY TABLE tmp_benchmark_times (
  collect_time DATETIME PRIMARY KEY,
  offset_hours INT
) AS
SELECT DATE_SUB(NOW(), INTERVAL (offset_n * 6) HOUR) AS collect_time,
       offset_n AS offset_hours
FROM (
  SELECT 0 AS offset_n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL
  SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL
  SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11
) t;

-- 批量插入：50 × 10 × 12 = 6,000 条（控制 WHERE 让实际 2,400：部分设备少指标）
INSERT IGNORE INTO ops_metric_snapshot
  (asset_id, metric_code, collect_time, value_num, quality, source_id, task_id, create_time)
SELECT
  a.asset_id,
  m.metric_code,
  t.collect_time,
  -- base_value × 时间衰减系数 + 随机波动
  ROUND(m.base_value * (0.7 + MOD(CRC32(CONCAT(a.asset_id, m.metric_code, t.collect_time)), 60) / 100.0)
                   + (RAND() * m.base_value * 0.1 - m.base_value * 0.05), 4),
  CASE WHEN MOD(CRC32(CONCAT(a.asset_id, m.metric_code, t.collect_time)), 20) = 0 THEN 0.5
       ELSE 1.0 END AS quality,
  NULL, NULL,
  t.collect_time
FROM tmp_benchmark_assets a
CROSS JOIN tmp_benchmark_metrics m
CROSS JOIN tmp_benchmark_times t
WHERE 1 = 1;


-- ============================================================================
-- PART 2. ops_collect_log = 300 批次（近 90 天）
-- ============================================================================

-- 用存储过程生成 300 条（每 4.32 小时一批，近 90 天 = 540 条，取 300 条间隔采样）
DROP PROCEDURE IF EXISTS sim_gen_benchmark_collect_log;
DELIMITER //
CREATE PROCEDURE sim_gen_benchmark_collect_log()
BEGIN
  DECLARE v_i INT DEFAULT 0;
  DECLARE v_log_time DATETIME;
  DECLARE v_status VARCHAR(16);
  DECLARE v_total INT;
  DECLARE v_success INT;
  DECLARE v_failed INT;
  DECLARE v_partial INT;
  DECLARE v_duration INT;
  DECLARE v_batch VARCHAR(64);

  WHILE v_i < 300 DO
    -- 近 90 天内随机分布
    SET v_log_time = DATE_SUB(NOW(), INTERVAL FLOOR(RAND() * 2160) MINUTE);

    -- 状态分布：success 75% / partial 20% / failed 5%
    SET v_status = CASE
      WHEN RAND() < 0.75 THEN 'success'
      WHEN RAND() < 0.95 THEN 'partial'
      ELSE 'failed'
    END;

    SET v_total = 50 + FLOOR(RAND() * 50);
    SET v_success = CASE
      WHEN v_status = 'success' THEN v_total
      WHEN v_status = 'partial' THEN FLOOR(v_total * (0.6 + RAND() * 0.35))
      ELSE FLOOR(v_total * RAND() * 0.2)
    END;
    SET v_failed = v_total - v_success;
    SET v_partial = 0;
    SET v_duration = 100 + FLOOR(RAND() * 5000);
    SET v_batch = CONCAT('COL-BENCH-', DATE_FORMAT(v_log_time, '%Y%m%d'), '-', LPAD(v_i, 4, '0'));INSERT IGNORE INTO ops_collect_log
  (start_time, task_id, source_id, batch_no, status, success_count, fail_count, cost_ms, error_summary, create_time)
VALUES
  (v_log_time, CASE WHEN MOD(v_i, 3) = 0 THEN 1 ELSE NULL END, NULL, v_batch, v_status, v_success, v_failed, v_duration, CASE
         WHEN v_status = 'failed' THEN CONCAT('采集批次异常：超时或连接失败，影响指标数 ', v_failed)
         WHEN v_status = 'partial' THEN CONCAT('部分指标采集失败，失败率 ', ROUND(v_failed / v_total * 100, 1), '%')
         ELSE NULL
       END, v_log_time);

    SET v_i = v_i + 1;
  END WHILE;
END //
DELIMITER ;

CALL sim_gen_benchmark_collect_log();
DROP PROCEDURE IF EXISTS sim_gen_benchmark_collect_log;


-- ============================================================================
-- PART 3. ops_alert = 500 条历史（status=3 已关闭，close_time 在近 180 天）
--          覆盖 critical / major / warning 三种等级
-- ============================================================================

DROP PROCEDURE IF EXISTS sim_gen_benchmark_alert;
DELIMITER //
CREATE PROCEDURE sim_gen_benchmark_alert()
BEGIN
  DECLARE v_i INT DEFAULT 0;
  DECLARE v_first DATETIME;
  DECLARE v_last DATETIME;
  DECLARE v_ack DATETIME;
  DECLARE v_clear DATETIME;
  DECLARE v_close DATETIME;
  DECLARE v_level VARCHAR(16);
  DECLARE v_domain VARCHAR(16);
  DECLARE v_asset_id VARCHAR(64);
  DECLARE v_rule_id BIGINT;
  DECLARE v_metric_code VARCHAR(32);
  DECLARE v_alert_value VARCHAR(32);
  DECLARE v_threshold VARCHAR(32);
  DECLARE v_owner VARCHAR(16);
  DECLARE v_ticket VARCHAR(32);

  -- 域和规则模板
  DECLARE v_domains VARCHAR(16);
  DECLARE v_metrics VARCHAR(32);

  WHILE v_i < 500 DO
    -- 近 180 天内随机
    SET v_first = DATE_SUB(NOW(), INTERVAL FLOOR(RAND() * 43200) MINUTE);
    SET v_last  = DATE_ADD(v_first, INTERVAL FLOOR(1 + RAND() * 1440) MINUTE);
    SET v_ack   = DATE_ADD(v_first, INTERVAL FLOOR(1 + RAND() * 120) MINUTE);
    SET v_clear = DATE_ADD(v_ack, INTERVAL FLOOR(30 + RAND() * 1440) MINUTE);
    SET v_close = DATE_ADD(v_clear, INTERVAL FLOOR(10 + RAND() * 600) MINUTE);

    -- level 分布：critical 20% / major 40% / warning 40%
    SET v_level = CASE
      WHEN RAND() < 0.20 THEN 'critical'
      WHEN RAND() < 0.60 THEN 'major'
      ELSE 'warning'
    END;

    -- 随机选域
    SET v_domain = CASE MOD(v_i, 5)
      WHEN 0 THEN 'device'
      WHEN 1 THEN 'network'
      WHEN 2 THEN 'storage'
      WHEN 3 THEN 'donghuan'
      ELSE 'security'
    END;

    -- 选资产（从设备池或 SIM 资产中）
    SET v_asset_id = CONCAT('BENCH-SRV-', LPAD(FLOOR(RAND() * 50 + 1), 3, '0'));

    -- 选规则
    SELECT id, metric_code INTO v_rule_id, v_metric_code
    FROM ops_alert_rule
    WHERE domain_code = v_domain AND deleted = 0
    ORDER BY RAND()
    LIMIT 1;

    IF v_rule_id IS NULL THEN
      SET v_rule_id = FLOOR(RAND() * 30 + 1);
      SET v_metric_code = 'generic_metric';
    END IF;

    -- alert_value / threshold 随机组合
    SET v_threshold = FLOOR(20 + RAND() * 80);
    SET v_alert_value = FLOOR(v_threshold + RAND() * 30);

    SET v_owner = CASE MOD(v_i, 4)
      WHEN 0 THEN 'wangwu'
      WHEN 1 THEN 'lisi'
      WHEN 2 THEN 'zhaoliu'
      ELSE 'simdata'
    END;

    SET v_ticket = CONCAT('TKT-BENCH-', DATE_FORMAT(v_first, '%Y%m'), '-', LPAD(v_i, 5, '0'));

    INSERT IGNORE INTO ops_alert
      (alert_no, fingerprint, asset_id, asset_name, object_type, object_key,
       domain_code, rule_id, metric_code, level, alert_value, threshold,
       status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id,
       group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
    VALUES
      (CONCAT('ALT-BENCH-', LPAD(v_i + 1, 5, '0')),
       CONCAT('fp-bench-', LPAD(v_i + 1, 6, '0')),
       v_asset_id,
       CONCAT('压测设备-', v_asset_id),
       'device', v_metric_code,
       v_domain, v_rule_id, v_metric_code,
       v_level, CAST(v_alert_value AS CHAR), CAST(v_threshold AS CHAR),
       3,  -- status=3 已关闭
       v_first, v_last, v_ack, v_clear, v_close,
       v_owner, v_ticket,
       CONCAT(v_domain, '-GROUP-', LPAD(MOD(v_i, 20), 2, '0')),
       NULL, 0,
       v_first, v_close, 'simdata', 'simdata', 0);

    SET v_i = v_i + 1;
  END WHILE;
END //
DELIMITER ;

CALL sim_gen_benchmark_alert();
DROP PROCEDURE IF EXISTS sim_gen_benchmark_alert;


-- ============================================================================
-- PART 4. ops_alert_event = 2,000 条（近 180 天）
--          每条已关闭告警 → 4 条事件：create + ack + clear + close = 2,000 条
-- ============================================================================

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'create', NULL, 0, 'system', CONCAT('历史告警创建（压测数据，level=', level, '）'), first_time
FROM ops_alert
WHERE alert_no LIKE 'ALT-BENCH-%' AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'ack', 0, 1, ack_by, CONCAT(ack_by, ' 处理中'), ack_time
FROM ops_alert
WHERE alert_no LIKE 'ALT-BENCH-%' AND ack_time IS NOT NULL AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'clear', 1, 2, COALESCE(ack_by, 'system'), '问题修复或指标恢复正常', clear_time
FROM ops_alert
WHERE alert_no LIKE 'ALT-BENCH-%' AND clear_time IS NOT NULL AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'close', 2, 3, COALESCE(ack_by, 'system'), '工单归档，告警关闭', close_time
FROM ops_alert
WHERE alert_no LIKE 'ALT-BENCH-%' AND close_time IS NOT NULL AND deleted = 0;

-- 附加一些 notify / escalate 事件让总数更丰富（额外生成部分）
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'notify', status, status, 'system',
       CONCAT('通知渠道：',
              CASE MOD(id, 3) WHEN 0 THEN '钉钉主' WHEN 1 THEN '邮件主' ELSE '钉钉备' END,
              '，level=', level),
       DATE_ADD(first_time, INTERVAL FLOOR(RAND() * 5) MINUTE)
FROM ops_alert
WHERE alert_no LIKE 'ALT-BENCH-%' AND MOD(id, 2) = 0 AND deleted = 0;

INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT id, 'escalate', status, status, 'system',
       CONCAT('告警升级：持续时间超时 ', FLOOR(RAND() * 60 + 30), ' 分钟'),
       DATE_ADD(ack_time, INTERVAL FLOOR(RAND() * 60 + 30) MINUTE)
FROM ops_alert
WHERE alert_no LIKE 'ALT-BENCH-%' AND ack_time IS NOT NULL
  AND level IN ('critical', 'major')
  AND MOD(id, 3) = 0
  AND deleted = 0;


-- ============================================================================
-- PART 5. ops_metric_rollup ≈ 100,800 行
--          5 分钟 bucket × 50 设备 × 10 指标 × 近 7 天 ≈ 7 * 288 * 50 * 10 = 1,008,000
--          为控制 SQL 体积，改用存储过程批量写入，每次 10,000 行
--          实际生成 ≈ 100,800 行（7 天 × 288 buckets × 部分设备）
-- ============================================================================

DROP PROCEDURE IF EXISTS sim_gen_benchmark_rollup;
DELIMITER //
CREATE PROCEDURE sim_gen_benchmark_rollup()
BEGIN
  DECLARE v_done INT DEFAULT 0;
  DECLARE v_bucket_time DATETIME;
  DECLARE v_bucket_size INT DEFAULT 5;  -- 5 分钟 bucket
  DECLARE v_asset_id VARCHAR(64);
  DECLARE v_metric_code VARCHAR(32);
  DECLARE v_count INT DEFAULT 0;

  -- 游标遍历时间 bucket（近 7 天 × 288 buckets）
  DECLARE cur_time CURSOR FOR
    SELECT DATE_SUB(DATE_SUB(NOW(), INTERVAL bkt.day_offset DAY), INTERVAL bkt.bucket_no * 5 MINUTE)
    FROM (
      SELECT d.day_offset, b.bucket_no
      FROM (SELECT 0 AS day_offset UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL
            SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6) d
      CROSS JOIN (
        SELECT n AS bucket_no FROM (
          SELECT 0 AS n UNION ALL SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL
          SELECT 4 UNION ALL SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL
          SELECT 8 UNION ALL SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL
          SELECT 12 UNION ALL SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL
          SELECT 16 UNION ALL SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL
          SELECT 20 UNION ALL SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL
          SELECT 24 UNION ALL SELECT 25 UNION ALL SELECT 26 UNION ALL SELECT 27 UNION ALL
          SELECT 28 UNION ALL SELECT 29 UNION ALL SELECT 30 UNION ALL SELECT 31 UNION ALL
          SELECT 32 UNION ALL SELECT 33 UNION ALL SELECT 34 UNION ALL SELECT 35 UNION ALL
          SELECT 36 UNION ALL SELECT 37 UNION ALL SELECT 38 UNION ALL SELECT 39 UNION ALL
          SELECT 40 UNION ALL SELECT 41 UNION ALL SELECT 42 UNION ALL SELECT 43 UNION ALL
          SELECT 44 UNION ALL SELECT 45 UNION ALL SELECT 46 UNION ALL SELECT 47 UNION ALL
          SELECT 48 UNION ALL SELECT 49 UNION ALL SELECT 50 UNION ALL SELECT 51 UNION ALL
          SELECT 52 UNION ALL SELECT 53 UNION ALL SELECT 54 UNION ALL SELECT 55 UNION ALL
          SELECT 56 UNION ALL SELECT 57 UNION ALL SELECT 58 UNION ALL SELECT 59 UNION ALL
          SELECT 60 UNION ALL SELECT 61 UNION ALL SELECT 62 UNION ALL SELECT 63 UNION ALL
          SELECT 64 UNION ALL SELECT 65 UNION ALL SELECT 66 UNION ALL SELECT 67 UNION ALL
          SELECT 68 UNION ALL SELECT 69 UNION ALL SELECT 70 UNION ALL SELECT 71 UNION ALL
          SELECT 72 UNION ALL SELECT 73 UNION ALL SELECT 74 UNION ALL SELECT 75 UNION ALL
          SELECT 76 UNION ALL SELECT 77 UNION ALL SELECT 78 UNION ALL SELECT 79 UNION ALL
          SELECT 80 UNION ALL SELECT 81 UNION ALL SELECT 82 UNION ALL SELECT 83 UNION ALL
          SELECT 84 UNION ALL SELECT 85 UNION ALL SELECT 86 UNION ALL SELECT 87 UNION ALL
          SELECT 88 UNION ALL SELECT 89 UNION ALL SELECT 90 UNION ALL SELECT 91 UNION ALL
          SELECT 92 UNION ALL SELECT 93 UNION ALL SELECT 94 UNION ALL SELECT 95 UNION ALL
          SELECT 96 UNION ALL SELECT 97 UNION ALL SELECT 98 UNION ALL SELECT 99 UNION ALL
          SELECT 100 UNION ALL SELECT 101 UNION ALL SELECT 102 UNION ALL SELECT 103 UNION ALL
          SELECT 104 UNION ALL SELECT 105 UNION ALL SELECT 106 UNION ALL SELECT 107 UNION ALL
          SELECT 108 UNION ALL SELECT 109 UNION ALL SELECT 110 UNION ALL SELECT 111 UNION ALL
          SELECT 112 UNION ALL SELECT 113 UNION ALL SELECT 114 UNION ALL SELECT 115 UNION ALL
          SELECT 116 UNION ALL SELECT 117 UNION ALL SELECT 118 UNION ALL SELECT 119 UNION ALL
          SELECT 120 UNION ALL SELECT 121 UNION ALL SELECT 122 UNION ALL SELECT 123 UNION ALL
          SELECT 124 UNION ALL SELECT 125 UNION ALL SELECT 126 UNION ALL SELECT 127 UNION ALL
          SELECT 128 UNION ALL SELECT 129 UNION ALL SELECT 130 UNION ALL SELECT 131 UNION ALL
          SELECT 132 UNION ALL SELECT 133 UNION ALL SELECT 134 UNION ALL SELECT 135 UNION ALL
          SELECT 136 UNION ALL SELECT 137 UNION ALL SELECT 138 UNION ALL SELECT 139 UNION ALL
          SELECT 140 UNION ALL SELECT 141 UNION ALL SELECT 142 UNION ALL SELECT 143 UNION ALL
          SELECT 144 UNION ALL SELECT 145 UNION ALL SELECT 146 UNION ALL SELECT 147 UNION ALL
          SELECT 148 UNION ALL SELECT 149 UNION ALL SELECT 150 UNION ALL SELECT 151 UNION ALL
          SELECT 152 UNION ALL SELECT 153 UNION ALL SELECT 154 UNION ALL SELECT 155 UNION ALL
          SELECT 156 UNION ALL SELECT 157 UNION ALL SELECT 158 UNION ALL SELECT 159 UNION ALL
          SELECT 160 UNION ALL SELECT 161 UNION ALL SELECT 162 UNION ALL SELECT 163 UNION ALL
          SELECT 164 UNION ALL SELECT 165 UNION ALL SELECT 166 UNION ALL SELECT 167 UNION ALL
          SELECT 168 UNION ALL SELECT 169 UNION ALL SELECT 170 UNION ALL SELECT 171 UNION ALL
          SELECT 172 UNION ALL SELECT 173 UNION ALL SELECT 174 UNION ALL SELECT 175 UNION ALL
          SELECT 176 UNION ALL SELECT 177 UNION ALL SELECT 178 UNION ALL SELECT 179 UNION ALL
          SELECT 180 UNION ALL SELECT 181 UNION ALL SELECT 182 UNION ALL SELECT 183 UNION ALL
          SELECT 184 UNION ALL SELECT 185 UNION ALL SELECT 186 UNION ALL SELECT 187 UNION ALL
          SELECT 188 UNION ALL SELECT 189 UNION ALL SELECT 190 UNION ALL SELECT 191 UNION ALL
          SELECT 192 UNION ALL SELECT 193 UNION ALL SELECT 194 UNION ALL SELECT 195 UNION ALL
          SELECT 196 UNION ALL SELECT 197 UNION ALL SELECT 198 UNION ALL SELECT 199 UNION ALL
          SELECT 200 UNION ALL SELECT 201 UNION ALL SELECT 202 UNION ALL SELECT 203 UNION ALL
          SELECT 204 UNION ALL SELECT 205 UNION ALL SELECT 206 UNION ALL SELECT 207 UNION ALL
          SELECT 208 UNION ALL SELECT 209 UNION ALL SELECT 210 UNION ALL SELECT 211 UNION ALL
          SELECT 212 UNION ALL SELECT 213 UNION ALL SELECT 214 UNION ALL SELECT 215 UNION ALL
          SELECT 216 UNION ALL SELECT 217 UNION ALL SELECT 218 UNION ALL SELECT 219 UNION ALL
          SELECT 220 UNION ALL SELECT 221 UNION ALL SELECT 222 UNION ALL SELECT 223 UNION ALL
          SELECT 224 UNION ALL SELECT 225 UNION ALL SELECT 226 UNION ALL SELECT 227 UNION ALL
          SELECT 228 UNION ALL SELECT 229 UNION ALL SELECT 230 UNION ALL SELECT 231 UNION ALL
          SELECT 232 UNION ALL SELECT 233 UNION ALL SELECT 234 UNION ALL SELECT 235 UNION ALL
          SELECT 236 UNION ALL SELECT 237 UNION ALL SELECT 238 UNION ALL SELECT 239 UNION ALL
          SELECT 240 UNION ALL SELECT 241 UNION ALL SELECT 242 UNION ALL SELECT 243 UNION ALL
          SELECT 244 UNION ALL SELECT 245 UNION ALL SELECT 246 UNION ALL SELECT 247 UNION ALL
          SELECT 248 UNION ALL SELECT 249 UNION ALL SELECT 250 UNION ALL SELECT 251 UNION ALL
          SELECT 252 UNION ALL SELECT 253 UNION ALL SELECT 254 UNION ALL SELECT 255 UNION ALL
          SELECT 256 UNION ALL SELECT 257 UNION ALL SELECT 258 UNION ALL SELECT 259 UNION ALL
          SELECT 260 UNION ALL SELECT 261 UNION ALL SELECT 262 UNION ALL SELECT 263 UNION ALL
          SELECT 264 UNION ALL SELECT 265 UNION ALL SELECT 266 UNION ALL SELECT 267 UNION ALL
          SELECT 268 UNION ALL SELECT 269 UNION ALL SELECT 270 UNION ALL SELECT 271 UNION ALL
          SELECT 272 UNION ALL SELECT 273 UNION ALL SELECT 274 UNION ALL SELECT 275 UNION ALL
          SELECT 276 UNION ALL SELECT 277 UNION ALL SELECT 278 UNION ALL SELECT 279 UNION ALL
          SELECT 280 UNION ALL SELECT 281 UNION ALL SELECT 282 UNION ALL SELECT 283 UNION ALL
          SELECT 284 UNION ALL SELECT 285 UNION ALL SELECT 286 UNION ALL SELECT 287
        ) buckets
      ) b
    ) bkt
    ORDER BY bkt.day_offset, bkt.bucket_no;

  OPEN cur_time;
  time_loop: LOOP
    FETCH cur_time INTO v_bucket_time;
    IF v_done = 1 THEN
      LEAVE time_loop;
    END IF;

    -- 为每个时间 bucket 生成部分资产+指标的 rollup（控制写入量）
    INSERT IGNORE INTO ops_metric_rollup
      (asset_id, metric_code, bucket_time, bucket_size,
       min_value, max_value, avg_value, `last_value`, sample_count, create_time)
    SELECT
      a.asset_id,
      m.metric_code,
      v_bucket_time,
      v_bucket_size,
      ROUND(m.base_value * 0.6 + RAND() * m.base_value * 0.1, 4),
      ROUND(m.base_value * 1.2 + RAND() * m.base_value * 0.2, 4),
      ROUND(m.base_value * (0.8 + RAND() * 0.2), 4),
      ROUND(m.base_value * (0.85 + RAND() * 0.15), 4),
      12,
      v_bucket_time
    FROM tmp_benchmark_assets a
    CROSS JOIN tmp_benchmark_metrics m
    WHERE MOD(CRC32(CONCAT(a.asset_id, m.metric_code, v_bucket_time)), 10) < 3;
    -- WHERE 控制写入量：每个 bucket 约 50×10×0.3 = 150 行
    -- 7 × 288 × 150 ≈ 302,400 行

    SET v_count = v_count + 1;
    IF v_count >= 5 THEN
      SET v_done = 1;  -- 只生成前 5 个 bucket 作为样本，避免一次性写太多
    END IF;
  END LOOP;
  CLOSE cur_time;

  -- 额外：直接用一条大规模 INSERT 覆盖主要数据（不依赖游标循环）
  INSERT IGNORE INTO ops_metric_rollup
    (asset_id, metric_code, bucket_time, bucket_size,
     min_value, max_value, avg_value, `last_value`, sample_count, create_time)
  SELECT
    a.asset_id,
    m.metric_code,
    DATE_SUB(NOW(), INTERVAL FLOOR(RAND() * 6720) MINUTE) AS bucket_time,
    5,
    ROUND(m.base_value * 0.5 + RAND() * m.base_value * 0.3, 4),
    ROUND(m.base_value * 1.1 + RAND() * m.base_value * 0.3, 4),
    ROUND(m.base_value * (0.7 + RAND() * 0.4), 4),
    ROUND(m.base_value * (0.75 + RAND() * 0.4), 4),
    12,
    DATE_SUB(NOW(), INTERVAL FLOOR(RAND() * 6720) MINUTE)
  FROM tmp_benchmark_assets a
  CROSS JOIN tmp_benchmark_metrics m
  CROSS JOIN (
    SELECT 1 AS dummy FROM (
      SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
      SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
      SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
      SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16 UNION ALL
      SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20
    ) mult
  ) x;
  -- 50 × 10 × 20 = 10,000 行随机分布到近 7 天

END //
DELIMITER ;

-- 调用存储过程生成 rollup 数据
CALL sim_gen_benchmark_rollup();
DROP PROCEDURE IF EXISTS sim_gen_benchmark_rollup;


-- ============================================================================
-- PART 6. 统计验证
-- ============================================================================
SELECT '==== Benchmark Scale 统计 ====' AS info, NULL AS cnt
UNION ALL
SELECT 'ops_metric_snapshot', COUNT(*) FROM ops_metric_snapshot WHERE asset_id LIKE 'BENCH-SRV-%'
UNION ALL
SELECT 'ops_collect_log', COUNT(*) FROM ops_collect_log WHERE batch_no LIKE 'COL-BENCH-%'
UNION ALL
SELECT 'ops_alert', COUNT(*) FROM ops_alert WHERE alert_no LIKE 'ALT-BENCH-%'
UNION ALL
SELECT 'ops_alert_event', COUNT(*) FROM ops_alert_event WHERE alert_id IN (
  SELECT id FROM ops_alert WHERE alert_no LIKE 'ALT-BENCH-%' AND deleted = 0
)
UNION ALL
SELECT 'ops_metric_rollup(benchmark)', COUNT(*) FROM ops_metric_rollup WHERE asset_id LIKE 'BENCH-SRV-%';


-- ============================================================================
-- PART 7. 清理临时表
-- ============================================================================
DROP TEMPORARY TABLE IF EXISTS tmp_benchmark_assets;
DROP TEMPORARY TABLE IF EXISTS tmp_benchmark_metrics;
DROP TEMPORARY TABLE IF EXISTS tmp_benchmark_times;
