-- ============================================================================
-- I0 场景与数据准备增强：在已执行的 007_scene_ai 上兼容升级。
-- 新增版本化评估集/样本、模型评估、服务映射、效果基线及标签种子。
-- 全部 DDL IF NOT EXISTS、种子 INSERT IGNORE，可安全重试。
-- ============================================================================

CREATE TABLE IF NOT EXISTS ops_scene_dataset (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dataset_code VARCHAR(64) NOT NULL,
  dataset_name VARCHAR(128) NOT NULL,
  scene_code VARCHAR(32) NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  window_start DATETIME NULL,
  window_end DATETIME NULL,
  required_positive INT UNSIGNED NOT NULL DEFAULT 30,
  required_negative INT UNSIGNED NOT NULL DEFAULT 100,
  positive_count INT UNSIGNED NOT NULL DEFAULT 0,
  negative_count INT UNSIGNED NOT NULL DEFAULT 0,
  sample_count INT UNSIGNED NOT NULL DEFAULT 0,
  label_definition VARCHAR(1024) NOT NULL,
  source_type VARCHAR(16) NOT NULL DEFAULT 'history' COMMENT 'history/import/synthetic',
  source_ref VARCHAR(512) NULL COMMENT '来源表、导出批次或对象存储引用',
  confidence DECIMAL(4,3) NOT NULL DEFAULT 0 COMMENT '0–1；短窗口必须显式降低置信度',
  status VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT 'draft/ready/frozen/archived',
  checksum CHAR(64) NULL COMMENT '冻结样本的 SHA-256',
  owner_name VARCHAR(64) NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_dataset_version (dataset_code, version, deleted),
  KEY idx_dataset_scene (scene_code, status),
  KEY idx_dataset_window (window_start, window_end)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='智能场景版本化评估集';

CREATE TABLE IF NOT EXISTS ops_scene_eval_sample (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dataset_id BIGINT UNSIGNED NOT NULL,
  sample_key VARCHAR(128) NOT NULL COMMENT '评估集内幂等键',
  sample_time DATETIME NOT NULL,
  label TINYINT UNSIGNED NOT NULL COMMENT '0 负样本 / 1 正样本',
  asset_id VARCHAR(128) NULL,
  feature_values JSON NULL,
  evidence_json JSON NULL COMMENT '根因、影响服务、阈值日期等扩展标注',
  create_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  UNIQUE KEY uk_dataset_sample (dataset_id, sample_key),
  KEY idx_sample_label (dataset_id, label),
  KEY idx_sample_time (dataset_id, sample_time),
  CONSTRAINT fk_sample_dataset FOREIGN KEY (dataset_id) REFERENCES ops_scene_dataset(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='智能场景评估样本';

CREATE TABLE IF NOT EXISTS ops_model (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  model_code VARCHAR(64) NOT NULL,
  model_name VARCHAR(128) NOT NULL,
  scene_code VARCHAR(32) NOT NULL,
  model_type VARCHAR(24) NOT NULL DEFAULT 'rule' COMMENT 'rule/statistical/ml/external',
  version VARCHAR(32) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT 'draft/baseline/validated/gray/published/retired',
  feature_codes JSON NOT NULL,
  training_dataset_ref VARCHAR(128) NULL,
  dataset_id BIGINT UNSIGNED NULL COMMENT '评估集 ID',
  owner_name VARCHAR(64) NOT NULL,
  description VARCHAR(1024) NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_model_version (model_code, version, deleted),
  KEY idx_model_scene (scene_code, status),
  CONSTRAINT fk_model_dataset FOREIGN KEY (dataset_id) REFERENCES ops_scene_dataset(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='智能场景模型版本登记';

CREATE TABLE IF NOT EXISTS ops_model_eval (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  eval_no VARCHAR(64) NOT NULL,
  model_id BIGINT UNSIGNED NOT NULL,
  dataset_id BIGINT UNSIGNED NOT NULL,
  accuracy DECIMAL(8,6) NULL,
  recall DECIMAL(8,6) NULL,
  false_positive_rate DECIMAL(8,6) NULL,
  latency_ms DECIMAL(12,3) NULL,
  baseline_metrics JSON NULL,
  sample_count INT UNSIGNED NOT NULL,
  eval_checksum CHAR(64) NOT NULL,
  evaluated_by VARCHAR(64) NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_eval_no (eval_no),
  KEY idx_model_eval (model_id, create_time),
  CONSTRAINT fk_eval_model FOREIGN KEY (model_id) REFERENCES ops_model(id),
  CONSTRAINT fk_eval_dataset FOREIGN KEY (dataset_id) REFERENCES ops_scene_dataset(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='模型评估结果与规则基线对比';

CREATE TABLE IF NOT EXISTS ops_service_map (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  service_code VARCHAR(64) NOT NULL,
  service_name VARCHAR(128) NOT NULL,
  asset_id VARCHAR(128) NOT NULL,
  tenant_code VARCHAR(64) NULL,
  criticality VARCHAR(16) NOT NULL DEFAULT 'medium',
  status TINYINT NOT NULL DEFAULT 1,
  owner_name VARCHAR(64) NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_service_asset (service_code, asset_id, deleted),
  KEY idx_service_asset (asset_id),
  KEY idx_service_tenant (tenant_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='CI 与业务服务/租户映射';

CREATE TABLE IF NOT EXISTS ops_effect_metric (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  metric_code VARCHAR(32) NOT NULL,
  metric_name VARCHAR(128) NOT NULL,
  scene_code VARCHAR(32) NULL COMMENT '空表示平台级指标',
  formula VARCHAR(512) NOT NULL,
  calc_code VARCHAR(40) NOT NULL COMMENT '白名单计算器编码',
  target_text VARCHAR(255) NOT NULL,
  source_tables VARCHAR(512) NOT NULL,
  frequency VARCHAR(16) NOT NULL DEFAULT 'month',
  baseline_value DECIMAL(20,6) NULL,
  baseline_detail JSON NULL,
  baseline_input JSON NULL COMMENT '冻结的聚合输入，重放时禁止修改',
  baseline_window_start DATETIME NULL,
  baseline_window_end DATETIME NULL,
  sample_count INT UNSIGNED NOT NULL DEFAULT 0,
  source_evidence VARCHAR(1024) NULL,
  checksum CHAR(64) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'draft' COMMENT 'draft/frozen/archived',
  version INT UNSIGNED NOT NULL DEFAULT 1,
  owner_name VARCHAR(64) NOT NULL,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_effect_version (metric_code, version, deleted),
  KEY idx_effect_scene (scene_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='智能运维效果指标与可复现基线';

INSERT IGNORE INTO ops_feature
  (feature_code, feature_name, scene_code, feature_type, calc_normal, dimension_json,
   window_sec, version, status, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('alert_validity_label', '告警有效性标注', 'S-01', 'label', '人工复盘确认：1 有效告警，0 无需处置的误报', JSON_OBJECT('labelValues', JSON_ARRAY(0, 1)), 0, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('anomaly_window_label', '异常窗口标注', 'S-02', 'label', '已知故障区间为 1，稳定运行区间为 0，窗口前后 30 分钟为缓冲不计入', JSON_OBJECT('labelValues', JSON_ARRAY(0, 1)), 0, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('fault_root_cause_label', '故障根因标注', 'S-03', 'label', '以已闭环故障工单复盘确认的根因 CI 与原因编码为准', JSON_OBJECT('source', 'closed_ticket_review'), 0, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('impact_service_label', '实际影响服务标注', 'S-04', 'label', '记录故障实际影响的业务服务与租户集合，用于影响面召回计算', JSON_OBJECT('source', 'incident_review'), 0, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('capacity_cross_date_label', '容量阈值穿越日期标注', 'S-05', 'label', '实际资源水位首次穿越冻结阈值的日期', JSON_OBJECT('unit', 'date'), 0, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('part_failure_label', '部件故障标注', 'S-06', 'label', '以备件更换与维修验收记录确认部件是否发生目标故障', JSON_OBJECT('labelValues', JSON_ARRAY(0, 1)), 0, 1, 1, NOW(), NOW(), 'system', 'system', 0);

-- 回填草稿责任人；admin 仅为初始责任人，正式验收前应分配到实际人员。
UPDATE ops_scene
   SET owner_name = COALESCE(NULLIF(owner_name, ''), 'admin'),
       data_owner = COALESCE(NULLIF(data_owner, ''), 'admin'),
       model_owner = COALESCE(NULLIF(model_owner, ''), 'admin'),
       priority_score = ROUND(value_score * 0.5 + feasibility_score * 0.3 - risk_score * 0.2, 2),
       update_time = NOW()
 WHERE deleted = 0;

-- 每个场景先登记评估集版本和标注口径；真实样本导入并冻结后才可用于验收。
INSERT IGNORE INTO ops_scene_dataset
  (dataset_code, dataset_name, scene_code, version, required_positive, required_negative,
   label_definition, source_type, source_ref, confidence, status, owner_name,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('DS-S-01', '告警聚合降噪评估集', 'S-01', 1, 30, 100, '有效告警为 1；人工确认无需处置的误报为 0；同指纹 24h 重复只计 1 条', 'history', 'ops_alert,ops_alert_event', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('DS-S-02', '指标异常检测评估集', 'S-02', 1, 30, 100, '已知故障窗口为 1；稳定运行窗口为 0；边界前后 30 分钟不计入', 'history', 'ops_metric_snapshot,ops_metric_rollup', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('DS-S-03', '故障根因定位评估集', 'S-03', 1, 20, 80, '以已闭环故障工单复盘确认的根因 CI 与原因编码为准', 'history', 'ops_alert,ops_device_fault', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('DS-S-04', '业务影响分析评估集', 'S-04', 1, 20, 80, '以故障复盘确认的实际受影响服务和租户集合为准', 'history', 'ops_service_map,ops_device_fault', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('DS-S-05', '容量预测评估集', 'S-05', 1, 30, 100, '以实际水位首次穿越冻结阈值的日期为正样本标注', 'history', 'ops_metric_rollup,ops_compute_quota', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('DS-S-06', '部件故障预测评估集', 'S-06', 1, 20, 80, '以维修验收和备件更换记录确认部件故障为 1', 'history', 'ops_storage_disk_event,ops_device_fault_spare', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('DS-S-07', '磁盘日志清理评估集', 'S-07', 1, 20, 80, '以人工处置工单中清理必要性与执行结果作为标注', 'history', 'ops_device_fault,ops_oper_log', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('DS-S-08', '单端口隔离评估集', 'S-08', 1, 20, 80, '以端口故障及人工确认的可隔离性作为标注', 'history', 'ops_network_port,ops_device_fault', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('DS-S-09', '服务重启自愈评估集', 'S-09', 1, 20, 80, '满足 S-09 安全边界且健康检查异常为 1；禁止重启场景为 0', 'history', 'ops_device_snapshot,ops_device_fault', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('DS-S-10', '变更影响仿真评估集', 'S-10', 1, 20, 80, '以变更完成后复盘确认的实际影响面作为标注', 'history', 'ops_service_map,ops_oper_log', 0, 'draft', 'admin', NOW(), NOW(), 'system', 'system', 0);

INSERT IGNORE INTO ops_model
  (model_code, model_name, scene_code, model_type, version, status, feature_codes,
   training_dataset_ref, dataset_id, owner_name, description,
   create_time, update_time, create_by, update_by, deleted)
SELECT CONCAT('MODEL-', s.scene_code), CONCAT(s.scene_name, '规则基线'), s.scene_code,
       'rule', '0.1.0', 'baseline',
       CASE s.scene_code
         WHEN 'S-01' THEN JSON_ARRAY('alarm_burst_5m', 'alarm_fingerprint_repeat')
         WHEN 'S-02' THEN JSON_ARRAY('cpu_avg_15m', 'mem_avg_15m', 'is_business_hour')
         WHEN 'S-03' THEN JSON_ARRAY('uplink_peer_count')
         WHEN 'S-04' THEN JSON_ARRAY('downstream_host_count')
         WHEN 'S-05' THEN JSON_ARRAY('week_of_year', 'month_of_quarter')
         WHEN 'S-06' THEN JSON_ARRAY('disk_io_util_1h')
         WHEN 'S-07' THEN JSON_ARRAY('mem_avg_15m')
         WHEN 'S-08' THEN JSON_ARRAY('uplink_peer_count')
         WHEN 'S-09' THEN JSON_ARRAY('cpu_avg_15m', 'mem_avg_15m')
         ELSE JSON_ARRAY('uplink_peer_count', 'downstream_host_count')
       END,
       NULL, d.id, s.model_owner, 'I0 登记的规则基线版本；未通过真实评估前不得上线',
       NOW(), NOW(), 'system', 'system', 0
  FROM ops_scene s
  JOIN ops_scene_dataset d ON d.scene_code = s.scene_code AND d.version = 1 AND d.deleted = 0
 WHERE s.deleted = 0;

INSERT IGNORE INTO ops_effect_metric
  (metric_code, metric_name, scene_code, formula, calc_code, target_text, source_tables,
   frequency, status, version, owner_name, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('M-01', '自动化处置率', 'S-09', 'autoCompleted / eligibleAlerts × 100%', 'auto_rate', 'I3 ≥40%', 'ops_execution,ops_alert', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-02', '平均故障恢复时间', NULL, 'totalRecoverySeconds / recoveredCount / 60', 'mttr', '较基线下降≥30%', 'ops_alert,ops_device_fault', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-03', '告警准确率', 'S-01', 'validAlerts / totalAlerts × 100%', 'alert_accuracy', '≥85%', 'ops_alert,ops_alert_event', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-04', '告警量降幅', 'S-01', '(baselineAlertCount-currentAlertCount) / baselineAlertCount × 100%', 'alert_reduction', '≥40%', 'ops_alert', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-05', '根因 Top3 命中率', 'S-03', 'top3HitCount / reviewedFaultCount × 100%', 'top3_hit_rate', '≥80%', 'ops_model_eval,ops_device_fault', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-06', '预测有效性', 'S-05', 'validPredictionCount / totalPredictionCount × 100%', 'prediction_validity', '提前≥24h且准确≥80%', 'ops_model_eval', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-07', '人均管理机柜数', NULL, 'cabinetCount / operatorCount', 'cabinets_per_operator', '较基线提升≥50%', 'ops_asset_ref,dg_sys_user', 'quarter', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-08', '夜间无人值守时长', 'S-09', 'totalUnattendedSeconds / targetDays / 3600', 'unattended_hours', '目标场景≥8h/天', 'ops_execution,ops_oper_log', 'day', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-09', '自动执行可靠性', 'S-09', 'successExecutions / totalExecutions × 100%；另记录回退成功率', 'execution_reliability', '执行≥98%；回退100%', 'ops_execution', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-10', '变更失败率', 'S-10', 'failedChanges / totalChanges × 100%', 'change_failure_rate', '≤5%', 'ops_oper_log', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-11', '数据服务可用性', NULL, 'successfulCalls / totalCalls × 100%；另记录 P95 时延', 'service_availability', '≥99.9%；P95<500ms', 'ops_oper_log', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0),
  ('M-12', '数据质量六性达标率', NULL, 'passedQualityRules / totalQualityRules × 100%', 'quality_compliance', '≥95%', 'dg_quality_result', 'month', 'draft', 1, 'admin', NOW(), NOW(), 'system', 'system', 0);
