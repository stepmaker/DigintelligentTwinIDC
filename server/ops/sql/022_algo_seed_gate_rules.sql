-- ============================================================================
-- A2 门禁与准入审批：基线规则兜底 + 幂等键存储（itop_ops schema）
--
-- 口径（对应方案 10.4 A2-D1 / A2-F8）：
--   1. 七类门禁基线已在 020_algo_seed_gate 落库（准确率≥0.80、召回≥0.75、
--      误报率≤0.15、P95≤500ms、覆盖率≥0.60、SBOM 完整、一级风险归因 Top-N≥3），
--      本脚本以 INSERT IGNORE 再次声明，保证在 020 被跳过或部分回滚的环境中
--      基线仍然存在；已存在的同版本规则不会被覆盖（禁止静默改写已上线语义）。
--   2. 规则阈值调整必须新增 version（新增脚本或 POST /gate-rules 升版本），
--      本脚本不修改任何既有规则的状态与阈值。
--   3. algo_idempotency 为门禁重跑、审批提交、复核动作的幂等键存储，
--      重复请求返回首次结果（response_json），不产生第二条业务记录。
--   4. 全部语句可重复执行。
-- ============================================================================

CREATE TABLE IF NOT EXISTS algo_idempotency (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scope VARCHAR(48) NOT NULL COMMENT '业务作用域，如 gate-run / approval / approval-review:12',
  idem_key VARCHAR(128) NOT NULL COMMENT '请求头 Idempotency-Key',
  request_hash CHAR(64) NULL COMMENT '请求体 SHA-256，用于发现同键不同体',
  response_json JSON NULL COMMENT '首次响应数据，重复请求原样返回',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  UNIQUE KEY uk_idem (scope, idem_key),
  KEY idx_idem_time (create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='算法治理幂等键存储';

INSERT IGNORE INTO algo_gate_rule
  (rule_code, rule_name, gate_type, metric_code, compare_op, threshold_value,
   scope_type, scope_value, required_flag, version, status, note,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- 离线效果基线（A2-D1）
  ('G-ACC-80', '离线准确率', 'offline', 'accuracy', '>=', 0.800000,
   'global', NULL, 1, 1, 1, '低于基线即阻断', NOW(), NOW(), 'system', 'system', 0),
  ('G-RECALL-75', '离线召回率', 'offline', 'recall', '>=', 0.750000,
   'global', NULL, 1, 1, 1, '漏报不可接受场景上调', NOW(), NOW(), 'system', 'system', 0),
  ('G-FPR-15', '误报率', 'offline', 'false_positive_rate', '<=', 0.150000,
   'global', NULL, 1, 1, 1, '告警降噪类场景建议收紧至 0.10', NOW(), NOW(), 'system', 'system', 0),
  ('G-P95-500', '推理 P95 时延', 'perf', 'p95_latency_ms', '<=', 500.000000,
   'global', NULL, 1, 1, 1, '满足数字孪生实时刷新要求', NOW(), NOW(), 'system', 'system', 0),
  ('G-UNIT-COV', '单元测试代码覆盖率', 'unit', 'unit_coverage', '>=', 0.600000,
   'global', NULL, 0, 1, 1, '建议值，可按场景上调', NOW(), NOW(), 'system', 'system', 0),
  ('G-SBOM-COMPLETE', 'SBOM 与许可证完整', 'compliance', 'sbom_complete', 'exists', NULL,
   'global', NULL, 1, 1, 1, '依赖清单与许可证声明必须齐全', NOW(), NOW(), 'system', 'system', 0),
  ('G-EXP-TOP3', '可解释归因 Top-N', 'explain', 'explain_topk', 'exists', NULL,
   'risk', '1', 1, 1, 1, '一级风险算法必须提供 Top-3 特征贡献', NOW(), NOW(), 'system', 'system', 0);
