-- ============================================================================
-- A0 算法治理：门禁规则基线种子（itop_ops schema）
--
-- 口径（对应方案 5.3 / 10.4 A2-D1）：
--   1. 七类门禁：unit/offline/robust/simulate/perf/compliance/explain；
--   2. compare_op 使用 >=、<=、==、exists 四种；exists 时 threshold_value 为 NULL；
--   3. required_flag=1 表示必需项，任一不满足即 blocked；缺失输入为 insufficient；
--   4. 规则版本化：阈值调整必须新增 version，禁止改写已上线规则语义。
--   5. INSERT IGNORE 保证可重复执行，不覆盖人工调整过的同版本记录。
-- ============================================================================

INSERT IGNORE INTO algo_gate_rule
  (rule_code, rule_name, gate_type, metric_code, compare_op, threshold_value,
   scope_type, scope_value, required_flag, version, status, note,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- 单元测试
  ('G-UNIT-PASS', '单元测试通过率', 'unit', 'unit_pass_rate', '>=', 1.000000,
   'global', NULL, 1, 1, 1, '要求 100% 通过', NOW(), NOW(), 'system', 'system', 0),
  ('G-UNIT-COV', '单元测试代码覆盖率', 'unit', 'unit_coverage', '>=', 0.600000,
   'global', NULL, 0, 1, 1, '建议值，可按场景上调', NOW(), NOW(), 'system', 'system', 0),

  -- 离线效果（读取 ops_model_eval）
  ('G-ACC-80', '离线准确率', 'offline', 'accuracy', '>=', 0.800000,
   'global', NULL, 1, 1, 1, '低于基线即阻断', NOW(), NOW(), 'system', 'system', 0),
  ('G-RECALL-75', '离线召回率', 'offline', 'recall', '>=', 0.750000,
   'global', NULL, 1, 1, 1, '漏报不可接受场景上调', NOW(), NOW(), 'system', 'system', 0),
  ('G-FPR-15', '误报率', 'offline', 'false_positive_rate', '<=', 0.150000,
   'global', NULL, 1, 1, 1, '告警降噪类场景建议收紧至 0.10', NOW(), NOW(), 'system', 'system', 0),

  -- 鲁棒性
  ('G-ROBUST-0', '鲁棒性严重异常输出数', 'robust', 'robust_severe', '<=', 0.000000,
   'global', NULL, 1, 1, 1, '缺失指标/抖动/扩容场景不得产生严重错误输出', NOW(), NOW(), 'system', 'system', 0),

  -- 仿真越界（一级风险强制）
  ('G-BOUND-0', '仿真越界次数', 'simulate', 'simulate_out_of_bound', '<=', 0.000000,
   'risk', '1', 1, 1, 1, '温度/负载/容量越界为 0 才允许通过', NOW(), NOW(), 'system', 'system', 0),

  -- 性能
  ('G-P95-500', '推理 P95 时延', 'perf', 'p95_latency_ms', '<=', 500.000000,
   'global', NULL, 1, 1, 1, '满足数字孪生实时刷新要求', NOW(), NOW(), 'system', 'system', 0),

  -- 合规
  ('G-SBOM-COMPLETE', 'SBOM 与许可证完整', 'compliance', 'sbom_complete', 'exists', NULL,
   'global', NULL, 1, 1, 1, '依赖清单与许可证声明必须齐全', NOW(), NOW(), 'system', 'system', 0),

  -- 可解释（一级风险强制）
  ('G-EXP-TOP3', '可解释归因 Top-N', 'explain', 'explain_topk', 'exists', NULL,
   'risk', '1', 1, 1, 1, '一级风险算法必须提供 Top-3 特征贡献', NOW(), NOW(), 'system', 'system', 0);
