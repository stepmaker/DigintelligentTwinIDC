-- ============================================================================
-- I0 场景与数据准备（对应方案 4.8 / 9.7 I0-1～I0-5）
-- 版本：007_scene_ai
-- 内容：
--   1. ops_scene          场景定义（目标自治等级 A0–A4、闭环档位 C0–C4、评分、责任人）
--   2. ops_feature        特征与标签定义（计算口径 + 版本）
--   3. ops_knowledge      知识库（SOP / 案例 / 故障树 / 配置知识）
--   4. ops_knowledge_ref  知识引用关系（场景 / 模型 / CI）
--   5. 种子：场景清单 S-01～S-10、12 个特征、22 条知识
-- 说明：全部 CREATE TABLE IF NOT EXISTS + INSERT IGNORE，保证重复执行幂等。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. 场景定义
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_scene (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  scene_code VARCHAR(32) NOT NULL COMMENT '场景编号，如 S-01',
  scene_name VARCHAR(128) NOT NULL COMMENT '场景名称',
  category VARCHAR(32) NOT NULL DEFAULT 'analysis'
    COMMENT 'perception/description/analysis/decision/execute',
  input_data VARCHAR(512) NULL COMMENT '输入数据说明',
  capability_combo VARCHAR(512) NULL COMMENT '能力组合（算法/规则/执行器）',
  target_autonomy VARCHAR(8) NOT NULL DEFAULT 'A2' COMMENT '目标自治等级 A0–A4',
  current_autonomy VARCHAR(8) NOT NULL DEFAULT 'A0' COMMENT '当前自治等级',
  target_closed_loop VARCHAR(8) NOT NULL DEFAULT 'C2' COMMENT '目标闭环档位 C0–C4',
  current_closed_loop VARCHAR(8) NOT NULL DEFAULT 'C0' COMMENT '当前闭环档位',
  value_score DECIMAL(4,2) NOT NULL DEFAULT 0 COMMENT '价值评分 0–10',
  feasibility_score DECIMAL(4,2) NOT NULL DEFAULT 0 COMMENT '可行性评分 0–10',
  risk_score DECIMAL(4,2) NOT NULL DEFAULT 0 COMMENT '风险评分 0–10（越高越危险）',
  priority_score DECIMAL(5,2) NOT NULL DEFAULT 0 COMMENT '优先级=价值*0.5+可行*0.3-风险*0.2',
  key_metric VARCHAR(512) NULL COMMENT '关键指标与验收口径（10.6）',
  eval_dataset VARCHAR(512) NULL COMMENT '评估集说明（时间窗/样本量/标注口径）',
  rollback_plan VARCHAR(1024) NULL COMMENT '回退方案',
  owner_name VARCHAR(64) NULL COMMENT '场景责任人',
  data_owner VARCHAR(64) NULL COMMENT '数据 owner',
  model_owner VARCHAR(64) NULL COMMENT '模型 owner',
  status VARCHAR(16) NOT NULL DEFAULT 'planning'
    COMMENT 'planning/building/running/paused/closed',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_scene_code (scene_code, deleted),
  KEY idx_status (status),
  KEY idx_category (category)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='智能运维场景定义';

-- ---------------------------------------------------------------------------
-- 2. 特征与标签定义
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_feature (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  feature_code VARCHAR(64) NOT NULL COMMENT '特征编码',
  feature_name VARCHAR(128) NOT NULL,
  scene_code VARCHAR(32) NULL COMMENT '关联场景编号（可空，表示通用特征）',
  feature_type VARCHAR(24) NOT NULL DEFAULT 'metric'
    COMMENT 'metric/time/business/topology/alarm',
  calc_normal VARCHAR(1024) NOT NULL DEFAULT '' COMMENT '计算口径（SQL/公式自然语言）',
  dimension_json JSON NULL COMMENT '维度定义（设备/机房/业务周期等）',
  window_sec INT NOT NULL DEFAULT 300 COMMENT '窗口秒数，0 表示瞬时',
  version INT NOT NULL DEFAULT 1 COMMENT '口径版本，变更需升版本',
  status TINYINT NOT NULL DEFAULT 1 COMMENT '1 启用 / 0 停用',
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_feature_version (feature_code, version, deleted),
  KEY idx_scene (scene_code),
  KEY idx_type (feature_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='特征与标签定义';

-- ---------------------------------------------------------------------------
-- 3. 知识库
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_knowledge (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  knowledge_no VARCHAR(64) NOT NULL COMMENT '知识编号，如 KB-SOP-001',
  knowledge_type VARCHAR(24) NOT NULL DEFAULT 'sop'
    COMMENT 'sop/case/fault_tree/config/manual',
  title VARCHAR(255) NOT NULL,
  scene_code VARCHAR(32) NULL COMMENT '适用场景编号',
  asset_id VARCHAR(128) NULL COMMENT '关联资产（可空）',
  keyword VARCHAR(255) NULL COMMENT '检索关键词（逗号分隔）',
  content MEDIUMTEXT NULL COMMENT '知识正文（SOP 步骤 / 案例经过 / 故障树）',
  source VARCHAR(24) NOT NULL DEFAULT 'manual' COMMENT 'manual/import/ticket/ai',
  ticket_id VARCHAR(64) NULL COMMENT '来源工单号',
  status VARCHAR(16) NOT NULL DEFAULT 'published'
    COMMENT 'draft/published/archived',
  version INT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL,
  update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_knowledge_no (knowledge_no, deleted),
  KEY idx_type (knowledge_type),
  KEY idx_scene (scene_code),
  FULLTEXT KEY ft_knowledge (title, keyword, content) WITH PARSER ngram
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='运维知识库';

-- ---------------------------------------------------------------------------
-- 4. 知识引用关系
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_knowledge_ref (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  knowledge_id BIGINT UNSIGNED NOT NULL,
  ref_type VARCHAR(16) NOT NULL COMMENT 'scene/model/ci/alert',
  ref_value VARCHAR(128) NOT NULL COMMENT '引用对象标识',
  create_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system',
  UNIQUE KEY uk_knowledge_ref (knowledge_id, ref_type, ref_value),
  KEY idx_ref (ref_type, ref_value)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='知识引用关系';

-- ---------------------------------------------------------------------------
-- 5. 种子：场景清单（方案 4.8，S-01～S-10）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_scene
  (scene_code, scene_name, category, input_data, capability_combo,
   target_autonomy, current_autonomy, target_closed_loop, current_closed_loop,
   value_score, feasibility_score, risk_score, priority_score,
   key_metric, eval_dataset, rollback_plan,
   owner_name, data_owner, model_owner, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('S-01', '告警聚合降噪', 'perception',
   '活跃告警、拓扑关系、告警指纹',
   '时间窗聚合 + 拓扑父子收敛 + 指纹去重',
   'A2', 'A0', 'C2', 'C1', 9.0, 8.0, 3.0, 6.30,
   '告警量下降≥40%，误报率≤15%',
   '近 30 天告警流水，含人工确认的误报标注',
   '关闭聚合规则，回退原始告警直出',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0),
  ('S-02', '指标异常检测', 'perception',
   '指标时序、业务周期（工作日/时段）',
   '动态基线（EWMA+3σ+移动中位数）+ 偏离度',
   'A2', 'A0', 'C2', 'C1', 9.0, 8.0, 3.0, 6.30,
   '检出率≥90%，误报≤10%，异常到展示≤60s',
   '近 30–90 天指标序列，含已知故障区间标注',
   '关闭模型，回退固定阈值规则',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0),
  ('S-03', '故障根因定位', 'analysis',
   '告警、拓扑、变更记录、日志',
   '拓扑上溯 + 因果规则 + 相关性排序 + 相似案例',
   'A2', 'A0', 'C2', 'C0', 8.0, 6.0, 4.0, 4.60,
   'Top3 根因命中率≥80%',
   '近 90 天故障工单，含人工确认根因',
   '输出仅作建议，不自动处置；命中率不达标即下线',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0),
  ('S-04', '业务影响分析', 'analysis',
   'CI、服务映射、依赖图',
   '依赖图 + 影响传播 + 影响面排序',
   'A2', 'A0', 'C2', 'C0', 8.0, 7.0, 3.0, 5.50,
   '影响面召回≥90%',
   '近 90 天变更与故障影响记录',
   '仅展示建议影响面，人工确认后使用',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0),
  ('S-05', '容量预测', 'analysis',
   '5m/1d rollup、配额、资源水位',
   '线性/指数外推 + 季节因子',
   'A2', 'A0', 'C2', 'C1', 8.0, 8.0, 2.0, 6.00,
   '提前≥30 天告警，误差≤15%',
   '近 90 天资源水位序列',
   '预测仅供参考，扩容仍走人工审批',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0),
  ('S-06', '部件故障预测', 'analysis',
   '磁盘/电源/光模块劣化指标',
   '劣化趋势 + 阈值穿越 + 剩余寿命估计',
   'A2', 'A0', 'C2', 'C0', 9.0, 6.0, 4.0, 5.30,
   '提前≥7 天，准确率≥80%',
   '近 180 天部件更换记录与指标',
   '预测仅生成备件建议，不自动工单',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0),
  ('S-07', '磁盘/日志清理', 'execute',
   '主机指标、文件占用信息',
   'Runbook + 执行器（白名单路径）',
   'A3', 'A0', 'C2', 'C1', 7.0, 7.0, 6.0, 3.50,
   '成功率≥98%，回退 100%',
   '近 30 天清理工单与执行记录',
   '执行前快照 + 白名单校验 + 一键回滚',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0),
  ('S-08', '单端口隔离', 'execute',
   '交换机端口、拓扑、影响面',
   'Runbook + 影响面校验 + 执行器',
   'A3', 'A0', 'C2', 'C1', 7.0, 6.0, 8.0, 2.90,
   '影响面校验通过率 100%',
   '历史端口故障处置记录',
   '执行前影响面校验失败即中止；支持人工接管',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0),
  ('S-09', '服务重启自愈', 'execute',
   '健康检查、进程状态',
   '决策 + Runbook + 验证 + 限频',
   'A3', 'A0', 'C2', 'C0', 8.0, 5.0, 9.0, 3.10,
   '自愈率≥60%，误重启 0',
   '近 90 天服务异常与重启记录',
   '连续失败即停止自动重启并转人工；灰度机房先行',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0),
  ('S-10', '变更影响仿真', 'analysis',
   '资产、拓扑、变更单',
   '孪生仿真 + 影响分析',
   'A2', 'A0', 'C2', 'C0', 7.0, 6.0, 4.0, 3.90,
   '仿真覆盖率≥80%',
   '近 90 天变更单与影响结果',
   '仿真结果仅作参考，不阻断变更流程',
   NULL, NULL, NULL, 'planning', NOW(), NOW(), 'system', 'system', 0);

-- ---------------------------------------------------------------------------
-- 6. 种子：特征与标签定义（方案 I0-3）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_feature
  (feature_code, feature_name, scene_code, feature_type, calc_normal, dimension_json,
   window_sec, version, status, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('cpu_avg_15m', 'CPU 15 分钟均值', NULL, 'metric',
   'avg(ops_metric_latest.value_num) over 900s，按 asset_id 分组',
   JSON_OBJECT('groupBy', 'asset_id'), 900, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('mem_avg_15m', '内存 15 分钟均值', NULL, 'metric',
   'avg(ops_metric_latest.value_num) over 900s，按 asset_id 分组',
   JSON_OBJECT('groupBy', 'asset_id'), 900, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('disk_io_util_1h', '磁盘 IO 利用率 1 小时均值', 'S-06', 'metric',
   'avg(disk_util) over 3600s，按 asset_id+slot 分组',
   JSON_OBJECT('groupBy', 'asset_id,slot'), 3600, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('hour_of_day', '小时（0–23）', NULL, 'time',
   'HOUR(collect_time)', JSON_OBJECT('range', '0-23'), 0, 1, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('is_business_hour', '是否业务时段', 'S-02', 'time',
   'IF(HOUR BETWEEN 9 AND 18 AND WEEKDAY<5, 1, 0)', JSON_OBJECT('tz', 'Asia/Shanghai'), 0, 1, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('weekday', '星期（1–7）', NULL, 'time',
   'WEEKDAY(collect_time)+1', JSON_OBJECT('range', '1-7'), 0, 1, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('week_of_year', '年内周序', 'S-05', 'business',
   'WEEK(collect_time, 1)', JSON_OBJECT('range', '1-53'), 0, 1, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('month_of_quarter', '季度内月份序', 'S-05', 'business',
   '((MONTH(collect_time)-1) MOD 3)+1', JSON_OBJECT('range', '1-3'), 0, 1, 1,
   NOW(), NOW(), 'system', 'system', 0),
  ('uplink_peer_count', '上游邻居数量', 'S-03', 'topology',
   'count(ops_network_link) where a_asset_id=当前资产 and status=up',
   JSON_OBJECT('direction', 'uplink'), 0, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('downstream_host_count', '下游主机数量', 'S-04', 'topology',
   'count(distinct b_asset_id) where a_asset_id=当前资产',
   JSON_OBJECT('direction', 'downstream'), 0, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('alarm_burst_5m', '5 分钟告警突增度', 'S-01', 'alarm',
   'count(ops_alert) in 300s / (同资产同期基线均值+1)',
   JSON_OBJECT('groupBy', 'asset_id'), 300, 1, 1, NOW(), NOW(), 'system', 'system', 0),
  ('alarm_fingerprint_repeat', '同指纹重复告警次数', 'S-01', 'alarm',
   'count(ops_alert) group by fingerprint over 24h',
   JSON_OBJECT('groupBy', 'fingerprint'), 86400, 1, 1, NOW(), NOW(), 'system', 'system', 0);

-- ---------------------------------------------------------------------------
-- 7. 种子：知识库骨架（方案 I0-4，验收要求 ≥20 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_knowledge
  (knowledge_no, knowledge_type, title, scene_code, asset_id, keyword, content,
   source, ticket_id, status, version, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('KB-SOP-001', 'sop', '持续高温告警处置 SOP', 'S-02', NULL,
   '高温,温度,空调,动环',
   '1) 确认温度测点与阈值；2) 核对该区域空调运行状态与回风温度；3) 检查机柜进风是否被遮挡；4) 若 10 分钟内无下降趋势，通知动环值班并升级工单；5) 记录处置时间与恢复曲线。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-SOP-002', 'sop', '交换机端口 down 排查 SOP', 'S-08', NULL,
   '端口,down,链路,光模块',
   '1) 查看端口 oper_status 与 last_change；2) 检查对端端口状态与光功率；3) 核对最近变更记录；4) 更换光模块前先做回环测试；5) 恢复后验证流量与误码率。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-SOP-003', 'sop', '磁盘空间不足清理 SOP', 'S-07', NULL,
   '磁盘,清理,空间,日志',
   '1) 确认使用率与增长趋势；2) 定位大文件与日志目录（仅白名单路径）；3) 清理前做快照；4) 执行清理并复核释放量；5) 超过阈值立即回滚并转人工。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-SOP-004', 'sop', '服务重启自愈操作 SOP', 'S-09', NULL,
   '重启,自愈,进程,健康检查',
   '1) 校验健康检查连续失败次数≥3；2) 确认非变更窗口；3) 记录进程与端口快照；4) 执行重启并等待健康检查通过；5) 连续两次失败即停止自动重启并转人工。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-SOP-005', 'sop', '容量预警响应 SOP', 'S-05', NULL,
   '容量,扩容,水位,预测',
   '1) 核对预测曲线与实际水位偏差；2) 确认扩容资源与配额；3) 提交扩容变更单；4) 扩容后复核水位与告警收敛；5) 更新预测基线。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CASE-001', 'case', '案例：核心交换机上行链路抖动导致大面积告警', 'S-03', NULL,
   '交换机,链路抖动,告警风暴,相关性',
   '现象：5 分钟内 60+ 告警集中在同机房；根因：核心交换机上行光模块劣化；处置：更换光模块后告警 3 分钟内收敛；经验：优先按拓扑上溯收敛父子告警。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CASE-002', 'case', '案例：UPS 电池容量衰减引发备电不足', 'S-06', NULL,
   'UPS,电池,容量,备电',
   '现象：市电切换后备电时间骤降；根因：电池组容量衰减；处置：更换电池组并复核放电测试；经验：将容量率与内阻纳入预测特征。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CASE-003', 'case', '案例：存储坏盘重构期间性能下降', 'S-06', NULL,
   '存储,坏盘,重构,性能',
   '现象：重构期间 IO 延迟升高；根因：单盘重构占用带宽；处置：限速重构 + 错峰；经验：将重构进度纳入影响面分析。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CASE-004', 'case', '案例：批量主机 CPU 突增实为采集任务风暴', 'S-01', NULL,
   'CPU,采集,误报,风暴',
   '现象：多台主机 CPU 同时告警；根因：采集任务并发过高；处置：降低并发并错峰；经验：识别同源批量告警并合并为一条事件。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CASE-005', 'case', '案例：机房空调故障导致局部温升', 'S-02', NULL,
   '空调,温升,动环,联动',
   '现象：单列机柜温度持续上升；根因：列间空调压缩机故障；处置：切换备用空调并派单；经验：温度与空调状态联合判定可降低误报。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-FT-001', 'fault_tree', '故障树：服务不可用', 'S-03', NULL,
   '服务不可用,故障树,RCA',
   '顶事件：服务不可用；中间事件：主机故障 / 网络中断 / 依赖服务异常 / 配置错误；底事件：电源故障、磁盘故障、端口 down、DNS 异常、证书过期、发布回滚失败。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-FT-002', 'fault_tree', '故障树：网络时延升高', 'S-03', NULL,
   '时延,网络,故障树',
   '顶事件：网络时延升高；中间事件：链路拥塞 / 光模块劣化 / 路由震荡 / 设备 CPU 高；底事件：带宽打满、误码率上升、BGP 邻居翻动、ACL 误配。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-FT-003', 'fault_tree', '故障树：磁盘 IO 异常', 'S-06', NULL,
   '磁盘,IO,故障树',
   '顶事件：磁盘 IO 异常；中间事件：坏盘 / 重构 / 队列积压 / 缓存失效；底事件：介质错误、RAID 降级、IO 调度异常。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-FT-004', 'fault_tree', '故障树：动环温度异常', 'S-02', NULL,
   '动环,温度,故障树',
   '顶事件：机房温度异常；中间事件：制冷不足 / 热源增加 / 气流组织不当；底事件：空调故障、冷通道封闭失效、机柜密度超限。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CFG-001', 'config', 'SNMP 采集配置规范', NULL, NULL,
   'SNMP,v2c,v3,OID',
   'v2c 使用只读社区串；v3 优先 authPriv（SHA+AES）；OID 按厂商独立配置；采集间隔≥60s，单源 OID 数量≤50。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CFG-002', 'config', 'Modbus 点位配置规范', NULL, NULL,
   'Modbus,寄存器,字节序',
   '明确 unitId、寄存器地址基址（0/1 基）、数据类型与字节序；浮点必须声明 32 位与端序；每个点位配置缩放因子与单位。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CFG-003', 'config', '告警阈值配置基线', NULL, NULL,
   '告警,阈值,基线',
   'CPU>85% 持续 5min 触发 major；内存>90% 持续 5min 触发 major；机房温度>30℃ 持续 2min 触发 critical；阈值调整须走变更并记录依据。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CFG-004', 'config', '指标与特征口径冻结清单', NULL, NULL,
   '指标,口径,特征,I0',
   'I0 阶段冻结：保留原始值与单位；派生特征需登记 ops_feature 版本；口径变更必须升版本并回填说明，禁止直接改历史定义。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-CFG-005', 'config', 'CMDB 资产命名与编码规范', NULL, NULL,
   'CMDB,编码,命名,iTop',
   '资产编码遵循标准域编码规则，外部同步以 external_id 为幂等键；变更须留审计快照；资产下线用禁用而非物理删除。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-MAN-001', 'manual', '告警降噪评估集标注口径', 'S-01', NULL,
   '评估集,标注,降噪',
   '标注口径：以工单确认为准；同一指纹 24h 内重复只计 1 条有效告警；误报=人工确认无需处置；样本覆盖至少近 30 天。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0),
  ('KB-MAN-002', 'manual', '异常检测评估集标注口径', 'S-02', NULL,
   '评估集,标注,异常检测',
   '标注口径：已知故障区间为正样本，窗口前后各留 30 分钟缓冲；负样本取自稳定运行期；检出率与误报率按窗口级统计。',
   'manual', NULL, 'published', 1, NOW(), NOW(), 'system', 'system', 0);

-- ---------------------------------------------------------------------------
-- 8. 种子：知识引用关系（知识 → 场景）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_knowledge_ref (knowledge_id, ref_type, ref_value, create_time, create_by)
SELECT k.id, 'scene', k.scene_code, NOW(), 'system'
  FROM ops_knowledge k
 WHERE k.scene_code IS NOT NULL AND k.deleted = 0;
