# AI 数字孪生数据中心智能体模块设计和实施方案

**OpenMAIC + GLM 架构 · 八类生产 Agent + 四类实训 Agent 协同**

2026 年 12 月

|**文档名称**|AI 数字孪生数据中心智能体模块设计和实施方案|
|---|---|
|**架构底座**|OpenMAIC（多智能体编排骨架）+ GLM 系列私有化大模型|
|**适用场景**|数据中心智慧运维、AI 数字孪生联动、运维算法治理闭环、智能体应用学习与实践实训|
|**关联文档**|《智慧运维治理体系包》治理总纲；《算法治理模块设计与实施方案》V1.3；《运维技术治理模块设计与实施方案》V1.1；《智慧运维模块设计开发实施方案》；《数据治理模块设计开发实施方案》；I1 感知增强、I2 诊断与预测交付记录|
|**数据权威源**|本方案所有表名、字段、枚举、指标码均以现有平台实现为准（`server/ops/sql`、`server/ops/engines`、`src/pages/Agent`）；方案不再自定义与平台并行的第二套口径|
|**目标读者**|架构师、运维负责人、算法开发、培训与认证负责人、测试、安全评审人员|
|**版本**|V1.1（2026-12），替代 V1.0|
|**修订性质**|系统性修订：口径统一、职责重定位、新增智能体实训模块、指标与验收可判定化|

---

## 修订说明（V1.0 → V1.1）

|#|修订项|V1.0 问题|V1.1 处理|
|---|---|---|---|
|1|风险分级与执行模式|“低/中/高”与算法卷“一级/二级/三级”、`ops_decision.risk_level` 的 `medium`、`algo_asset.risk_level` 的 `1/2/3` 并存|§3.1 给出唯一权威映射表，Agent 统一输出 `risk_level TINYINT 1/2/3`，落库时按目标表转换|
|2|指标口径|“诊断准确率 ≥75%”不可计算、不可回放|§12 改为平台指标码（`rca_top3_hit_rate`、`evidence_complete_rate` 等）+ 样本下限 + `insufficient` 语义|
|3|Agent 职责|六类 Agent 重做了平台已有的确定性计算（去重、RCA、风险判定）|§4 全部改为“只读计算、只写叙事与草稿”，落点绑定既有表与引擎|
|4|数据落点|会话存 PostgreSQL、证据另建结构、工单另推送|§3.5 落点表：`ops_event`、`ops_event_evidence`、`ops_decision`、`ops_execution`、`ops_case`、`ops_knowledge`，禁止平行建表|
|5|组件选型|Kafka、Milvus、Airflow、Prometheus、PostgreSQL 五项在当前环境均不存在|§2.6 改为“现有优先 + 演进触发条件”，P1 不引入新中间件|
|6|孪生联动|调用“外部孪生平台接口”，传“设备 ID”|§9 改为同仓 3D 图层消费 `/api/ops/v1` 结果，点位键统一 `asset_id`，同步日志复用 `ops_twin_sync_log`|
|7|合规与版本|“梳理许可证、输出 SBOM”“版本管控”停留在口号|§10 Agent/提示词/技能登记为算法资产，走 `algo_gate_rule` 门禁与 `algo_release` 发布；中间件登记 `tech_asset` 走技术治理门禁|
|8|**新增功能**|无|**§5 基于智能体的应用学习与实践实训**：学习地图、沙盘实训、陪练、评分、题库、认证衔接、数据隔离|
|9|性能指标|3s/8s/10s 三处预算互相矛盾，无统计口径|§7.2 端到端预算倒推表；§12 定义窗口、样本数与统计规则|
|10|验收标准|“六类 Agent 全部可用”不可判定|§15 改为逐条可验证语句（接口、证据、审计、零自动执行）|

---

# 一、概述

## 1.1 建设目标

以 OpenMAIC 作为多智能体编排骨架、GLM 系列私有化大模型作为 LLM 基座，面向 AI 数字孪生数据中心智慧运维场景，在**不重复平台已有确定性计算**的前提下，提供七项能力：

|#|能力|交付形态|依赖的既有能力|
|---|---|---|---|
|1|告警摘要与收敛叙述|告警详情内摘要、影响面叙述|`perception.aggregateAlerts`、`ops_alert_group`、`ops_alert_event`|
|2|资产与拓扑上下文|结构化资产上下文、台账不一致清单|`/api/ops/v1/assets`、`ops_asset_ref`、`ops_topology_rel`、`ops_service_map`|
|3|故障根因解释|对 `ops_rca_result` Top-N 的解释、排除项、跨域关联|`server/ops/engines/rca.js`、`ops_rca_result`、`ops_impact_run`|
|4|预案匹配与准入裁决|预案摘要、`mode=suggest/confirm`、回滚方案文案|`ops_runbook`、`ops_decision`、`ops_execution`|
|5|工单与报告辅助|`ops_case` 草稿、故障简报、iTop 关联建议|`ops_case`、`ops_itop_ticket_rel`|
|6|数字孪生联动|3D 图层诊断投影、点位高亮、现场确认入口|`src/pages/Datacenter3D`、`src/components/3d/DiagnosisOverlay.tsx`、`ops_twin_sync_log`|
|7|**智能体应用学习与实训**|学习地图、沙盘演练、AI 陪练、自动评分、认证前置|`ops_knowledge`、`ops_case`、`ops_runbook`、`ops_rca_result`、`ops_autonomy_cert`|

模块深度对接现有底座：OpenMetadata 资产元数据、iTop 工单、MySQL 运维库、VictoriaMetrics 指标、3D 数字孪生前端、算法治理域（`/api/algo/v1`）、技术治理域（`/api/tech/v1`）、数据治理域；满足私有化部署、信创适配、运维数据不出域、全链路可审计、可纳入算法治理闭环的要求。

**模块定位：** 辅助增强型智能运维能力，不替代阈值告警、自动化规则、应急阻断与受控执行流程；高危处置动作强制人工复核审批，智能体只出结论、证据与草稿，不直接执行。

## 1.2 三层职责划分（本版核心原则）

平台已具备确定性计算与准入门禁，智能体若重复实现会形成“双判定源”，导致审计与复盘无法对齐。因此按三层划清边界：

|层|职责|实现位置|智能体权限|
|---|---|---|---|
|**计算层**|基线、异常、拓扑 RCA、影响面、容量与部件预测、Runbook 匹配、评估指标|`server/ops/engines/*`（baseline、anomaly、rca、evaluation、lineage、scheduler、log-ingest）|**只读**，不得重算，不得改写结论|
|**判定层**|门禁、准入、执行模式、自治认证、灰度|`ops_decision`、`algo_gate_run`、`ops_autonomy_cert`、`ops_gray_rule`、`ops_ai_rollout`|**只读**，不得越过门禁放宽执行|
|**叙事层**|语义归并、证据充分性判断、解释、缺失信息追问、工单与报告撰写、教学陪练|本模块 Agent|**只写**叙事字段与草稿，数值一律引用工具返回值|

一句话判据：**凡是能算出确定结果的，Agent 不算；凡是需要判断“话怎么说、证据够不够、还缺什么”的，Agent 负责。**

## 1.3 设计原则

1. **计算不重复：** Agent 不实现去重指纹、不实现 RCA 打分、不实现风险定级，全部消费既有引擎输出。
2. **判定不分散：** 风险等级、执行模式、审批节点只由 `algo_gate_rule` + `ops_decision.a3_eligible` + `ops_autonomy_cert` 决定。
3. **叙事不越权：** Agent 输出必须携带 `evidence_ids`，无证据不出结论；数值只能来自工具返回。
4. **契约先行：** 角色之间只通过结构化 JSON 交接（§3.4），Schema 校验失败即降级，不做“尽力解析”。
5. **单一数据源：** 会话、证据、决策、工单、知识全部落既有表，新增表仅限 `agent_*` 会话与实训域（§16.2）。
6. **默认影子：** 灰度复用 `ops_ai_rollout` 的 `off/shadow/on`，按机房生效，`off` 一键回退规则基线。
7. **可评估可回放：** 每次推理、工具调用、人工复核可按 `trace_id` 还原；评估样本不足时显式 `insufficient`。
8. **实训不越界：** 实训沙盘与生产库物理隔离，实训结果只作为认证前置，不替代真机观察指标。

## 1.4 范围边界

|**纳入**|多智能体编排、工具与模型网关、证据充分性判定、RCA 解释、准入裁决、工单草稿、3D 联动投影、智能体实训与认证前置、评估上报|
|---|---|
|**不纳入**|时序采集、日志采集、原始告警检测、RCA 打分算法、容量/部件预测算法、门禁规则判定、底层设备控制与受控执行、iTop 工单主数据维护|

## 1.5 与现有模块的边界（对齐表）

|能力域|归属模块|本模块关系|
|---|---|---|
|动态基线、异常检测、告警聚合|I1 感知（`ops_ai_baseline`、`ops_anomaly`、`ops_alert_group`、`ops_ai_rollout`）|只读消费，补充语义摘要，不改告警等级与状态|
|拓扑 RCA、影响面、容量与部件预测|I2 诊断（`rca.js`、`ops_diagnosis_run`、`ops_rca_result`、`ops_impact_run`）|只读 Top-N 结果，产出解释与排除项，不重排序|
|Runbook、决策准入、受控执行|I3 决策（`ops_runbook`、`ops_decision`、`ops_execution`、`ops_autonomy_cert`）|只读准入结论，产出预案摘要与回滚文案，写 `mode=suggest/confirm`|
|案例、再训练、复盘报告|I4 自适应（`ops_case`、`ops_retrain_request`、`ops_review_report`、`ops_a4_exception`）|写案例草稿，读 bad case 做提示词迭代|
|算法资产、门禁、发布、漂移|算法治理域（`algo_asset`、`algo_gate_rule`、`algo_release`、`algo_shadow_compare`）|Agent/提示词/技能作为算法资产登记与发布|
|中间件、许可证、信创、供应链|技术治理域（`tech_asset`、`tech_gate_rule`、`tech_license_rule`、`tech_artifact`）|GLM、OpenMAIC、LangGraph、向量库登记入库并过门禁|
|工单主数据与流转|iTop + `ops_itop_ticket_rel` + 工单模块|只生成 `ops_case` 草稿与 iTop 关联建议|
|资产台账与 3D 呈现|资产模块、`src/pages/Datacenter3D`|只读资产与拓扑，向 3D 提供投影数据|

## 1.6 现状基线（如实陈述）

|类别|现状|对方案的影响|
|---|---|---|
|已有可复用|30 个迁移脚本、7 个运维引擎、四角色权限、算法/技术治理门禁、3D 诊断图层、自监控表|P1 不需要新建计算能力|
|未接入|OpenMAIC、GLM 推理服务、KB 向量索引、Kafka|编排与推理为纯新增，须先做阶段 0 验证|
|指标历史|正式库 `ops_model_eval` / `ops_alert` 历史为 0 条，I0 门禁未通过|本方案不预设任何准确率实测值，全部标注“目标 + 待实测”|
|前端|`src/pages/Agent` 仅有 Overview、Orchestration、Security 三页骨架，全部状态固定“未接入”|页面禁止出现无来源数字，接入后按真实数据填充|

---

# 二、总体架构

## 2.1 分层架构

整体分五层，新增一个与生产隔离的**实训沙盘域**（与生产共用代码，独立数据源）：

```
触发源（告警/变更/巡检/对话/工单回调）       实训入口（学习地图/演练/考试）
        │                                        │
        ▼                                        ▼
[接入层] agent_gateway：幂等、鉴权、限流、租户/机房路由、负荷判定
        │                                        │
        ▼                                        ▼
[编排层] OpenMAIC（LangGraph 状态机、会话持久化、技能注册、回放）
   生产流水线 A1→A8                        实训流水线 T1→T4（沙盘命名空间）
        │                                        │
        ▼                                        ▼
[网关层] 模型调度 / 工具安全 / 评估上报 / 向量检索 / 沙盘隔离（五网关）
        │                                        │
        ▼                                        ▼
[组件层] MySQL（权威）｜VictoriaMetrics（可选）｜GLM 推理｜调度器｜会话与审计表
        │                                        │
        ▼                                        ▼
[底座层] 告警中心、OpenMetadata、iTop、3D 孪生前端、算法治理、技术治理、数据治理
```

## 2.2 三条数据流

|流|触发|链路|落库|
|---|---|---|---|
|事件驱动|告警中心新增/升级告警|`ops_alert` → 事件队列 → A2 告警收敛 → A3 资产 → A4 检索 → A5 诊断解释 → A6 裁决 → A7 工单草稿|`ops_alert_event`（摘要）、`ops_event`、`ops_event_evidence`、`ops_decision`、`ops_case`|
|交互式|ChatOps、告警详情“问助手”、工单回调|A1 意图路由 → 定向调用 A3/A4/A5 → 结果附证据返回|`agent_session`、`agent_step`（仅会话，不写业务结论）|
|实训|学习地图、演练、考试|T1 导航 → T2 陪练 → 沙盘工具（`_train` 库）→ T3 评分与讲评|`agent_train_session`、`agent_train_step`、`agent_train_score`|

## 2.3 接入层

- **事件接入：** 初期复用现有调度器轮询 + 队列表（与告警评估同节奏），实现幂等与削峰；Kafka 仅作为规模化演进项（§2.6 触发条件）。
- **交互接入：** ChatOps 入口、告警详情“问助手”、工单回调；统一由 A1 意图路由做权限与配额前置校验。
- **实训接入：** 独立命名空间与独立库连接，请求头携带 `X-Agent-Sandbox: <ns>`，网关据此路由数据源，生产工具一律不可达。
- **统一要求：** 所有入口生成 `trace_id`，与 `ops_event.trace_id`、`ops_oper_log.request_id` 贯通。

## 2.4 编排层

沿用 OpenMAIC 的角色管理、状态机、会话持久化、技能注册与会话回放，但**状态流转对齐既有事件状态机**，不新造一套：

`ops_event.status`：`open → describing → diagnosing → deciding → executing → verifying → closed`（异常分支 `failed` / `escalated`），每次 Agent 流转写 `ops_event_transition`。告警侧沿用 `ops_alert.status`：`0 未确认 → 1 已确认 → 2 已清除 → 3 已关闭`，Agent 不改状态，只追加 `ops_alert_event.event_type='notify'` 的摘要记录。

编排约束：单任务 `max_hops ≤ 12`、单 Agent 超时 ≤ 15s、总预算 ≤ 60s（深度诊断允许异步补发）、禁止 Agent 间环路（同一 `(agent, input_hash)` 二次进入即熔断）。

## 2.5 网关层（五类）

|网关|职责|关键约束|
|---|---|---|
|模型调度网关|多版本 GLM 路由、缓存、降级、分层推理|按 `agent_role + task_type` 路由；缓存键 = 告警指纹 + 模型版本 + 提示词版本；超时与重试上限 1 次|
|工具安全网关|鉴权、参数校验、白名单、服务账号、审计|白名单精确到 `method + path + 参数枚举`；写操作默认禁用；所有调用写 `ops_oper_log`|
|评估上报网关|推理、工具调用、人工复核标签上报算法治理|字段含 `trace_id`、`model_version`、`prompt_version`、`confidence`、`latency_ms`、`sample_count`|
|向量检索网关|向量召回与重排，返回 `knowledge_id` 与分数|MySQL `ops_knowledge` 为权威，索引可重建；引用必须落 `knowledge_id`|
|沙盘隔离网关|实训流量数据源路由、注入与重置|只连 `<db>_train`；跨库 JOIN 禁止；沙盘每日重置并留痕|

## 2.6 组件层：现有优先与演进触发条件

|组件|V1.0 写法|当前实际|V1.1 口径|演进触发条件|
|---|---|---|---|---|
|消息队列|Kafka|无，调度器 + 表队列|先 DB 队列 + `ops_scheduler_lock` 防并发|峰值待处理 > 5000 或端到端排队 > 60s 时评估 Kafka|
|向量库|Milvus / Chroma|无|`ops_knowledge` FULLTEXT（ngram）先行，向量索引作加速且可重建|知识条目 > 5 万或检索 P95 > 800ms|
|调度|Airflow|`server/ops/engines/scheduler.js`|复用调度器，运行记录写同构表|不引入 Airflow|
|会话存储|PostgreSQL|MySQL|MySQL `agent_session` / `agent_step`，保留 ≥90 天|不引入第二数据库|
|可观测|Prometheus + Loki|MySQL 指标 + 可选 VictoriaMetrics（`profile: metrics`）|`OPS_METRICS_STORE=mysql\|vm`，自监控写 `ops_self_monitor_alert`|不引入 Loki|
|模型服务|GLM 主备两档|未部署|轻量/主模型两档 + 规则引擎兜底，型号选型在阶段 0 定稿|显存与并发压测后定稿|

## 2.7 底座层

告警中心、资产元数据（OpenMetadata）、iTop 工单、3D 数字孪生前端、算法治理域、技术治理域、数据治理域、时序库（MySQL / VictoriaMetrics）。

---

# 三、数据契约与口径统一

## 3.1 风险等级与执行模式（唯一权威映射）

**权威定义：** `risk_level TINYINT：1 高 / 2 中 / 3 低`（与 `algo_asset.risk_level`、`tech_asset.risk_level` 一致）。

|场景|字段|取值|中文|
|---|---|---|---|
|算法/技术资产（权威）|`algo_asset.risk_level`、`tech_asset.risk_level`|1 / 2 / 3|高 / 中 / 低|
|运维决策与执行|`ops_decision.risk_level`、`ops_execution.risk_level`、`ops_runbook.risk_level`|`high` / `medium` / `low`|高 / 中 / 低（历史字符串，映射后写入）|
|算法执行模式|`algo_asset.exec_mode`|`simulate` / `assist` / `shadow` / `auto`|仿真推演 / 辅助建议 / 影子 / 自动决策|
|运维执行单模式|`ops_execution.mode`|`suggest` / `confirm` / `auto`|建议 / 人工确认 / 自动|

**转换规则：**

|数值|字符串|Agent 输出|允许最高 `exec_mode`|允许最高 `ops_execution.mode`|
|---|---|---|---|---|
|1|`high`|`risk_level=1`|`simulate` / `assist`（仅预案）|`suggest`（`confirm` 需双人复核 + A3 及以上认证；`auto` 禁止）|
|2|`medium`|`risk_level=2`|`assist` / `shadow`|`suggest`，`confirm` 需单人审批|
|3|`low`|`risk_level=3`|`auto`|`suggest`，满足门禁可 `confirm`|

Agent 一律输出数值 `risk_level`，并在同一结构体内附 `risk_text`（高/中/低）与 `mapping_version`，落库时按目标表转换。任何 Agent 不得自行上调/下调等级，等级只来自引擎与门禁。

## 3.2 审批与拦截矩阵

|风险|Agent 可产出|审批节点|系统拦截条件|审计留痕|
|---|---|---|---|---|
|低（3）|摘要、建议、`ops_case` 草稿|无|`algo_gate_run.result=blocked` 时不产出建议|`ops_oper_log`|
|中（2）|工单建议、`mode=suggest`|engineer 单人确认|门禁未通过或评估样本不足（`insufficient`）即禁止 `confirm`|`ops_oper_log` + `ops_execution_audit`|
|高（1）|仅预案与回滚方案文案|双人复核 + `ops_autonomy_cert` A3/A4 有效|无有效认证、无影子、无可解释归因任一缺失即 409 拒绝|`ops_oper_log` + `ops_execution_audit` + `algo_explain`|

**硬拦截：** 工具网关对 `execute`、`restart`、`switch`、`shutdown` 类动作默认关闭；开关只由 `ops_autonomy_cert` 与 `ops_gray_rule` 决定，Agent 无写权限。

## 3.3 指标口径与 `insufficient` 语义

|指标码|含义|单位|来源|样本不足处理|
|---|---|---|---|---|
|`accuracy` / `recall` / `false_positive_rate`|分类效果|0–1 小数|`ops_model_eval`|`metric=null`、`pass=false`、`status=insufficient`|
|`p95_latency_ms`|服务端计时（含网络）|毫秒|上报|同上|
|`rca_top3_hit_rate`|Top3 命中率|0–1|`evaluation.js`|同上|
|`impact_recall`|影响面召回|0–1|`evaluation.js`|同上|
|`evidence_complete_rate`|证据完整率|0–1|`evaluation.js`|同上|
|`part_failure_accuracy`|部件预测准确率|0–1|`evaluation.js`|同上|

统一规则：**0–1 用小数、不用百分数；时延用毫秒；样本不足必须是 `insufficient`，禁止展示为 0 或默认通过。** 前端所有数字必须带 `dataWindow`、`sampleCount`、`status`。

## 3.4 Agent 交接契约

所有 Agent 之间、Agent 与编排器之间只传以下结构（JSON Schema 摘要），自由文本只允许出现在 `claims[].text` 与 `summary`：

```json
{
  "trace_id": "TR-20261214-000123",
  "event_no": "EV-20261214-0007",
  "agent": "rca-explain",
  "stage": "diagnosing",
  "risk_level": 2,
  "risk_text": "中",
  "mapping_version": "risk-1.1",
  "claims": [
    {"claim_id": "c1", "text": "上游核心交换机端口抖动导致业务中断", "evidence_ids": ["E12", "E15"}, "confidence": 0.74}
  ],
  "evidence_refs": [
    {"evidence_id": "E12", "type": "metric", "ref_id": "ops_metric_latest:SW-CORE-01:if_in_errors", "knowledge_id": null},
    {"evidence_id": "E15", "type": "knowledge", "ref_id": "KB-CASE-0042", "knowledge_id": 42}
  ],
  "unknowns": ["缺少近 24h 变更记录"],
  "next_hint": "need_change_context",
  "degrade": null
}
```

校验规则（任一不满足即 `fail-fast`）：

1. `trace_id`、`agent`、`stage` 必填，`stage` 取值属于 `ops_event.status` 允许集合。
2. `claims[].evidence_ids` 非空；引用对象必须真实存在（`ops_event_evidence.id` 或 `ops_knowledge.id`）。
3. 结构体内不得出现未经工具返回的数值型结论（数值需出现在 `evidence_refs` 指向的载荷中）。
4. `risk_level` 属于 1/2/3，且不得高于引擎给出值。
5. 校验失败 → 事件置 `degrade=contract_invalid`，降级规则引擎，前端明示“智能诊断暂不可用”。

## 3.5 数据落点表（禁止平行建表）

|Agent 动作|目标表|关键字段|备注|
|---|---|---|---|
|告警摘要|`ops_alert_event`|`alert_id`、`event_type='notify'`、`detail`|不改 `ops_alert.status` 与 `level`|
|收敛叙述|`ops_alert_group` 只读 + `ops_event.summary`（新增字段见 §16.2）|`group_key`、`root_alert_id`|分组由 `perception.aggregateAlerts` 产生|
|事件与状态|`ops_event`、`ops_event_transition`|`dedup_key`、`confidence`、`trace_id`、`knowledge_ref`|状态只能按允许边迁移|
|证据|`ops_event_evidence`|`evidence_type` 扩词表：`rag`、`llm`（字段本身为 VARCHAR，无需 DDL）|证据必须可回溯到源记录|
|根因解释|`ops_decision`（追加一行）|`event_id`、`candidates`、`selected_plan`、`confidence`、`a3_eligible`（只读）|不覆盖引擎生成的 `ops_rca_result`|
|准入裁决|`ops_decision` + `ops_execution`|`mode='suggest'`、`approved_by` 由审批接口写|Agent 不写 `approved_by`|
|工单草稿|`ops_case`|`status='draft'`、`verified=0`、`evidence_json`|iTop 关联仅写 `ticket_id` 建议值|
|知识沉淀|`ops_knowledge` + `ops_knowledge_ref`|`source='ai'`、`status='draft'`、`version`|必须人工审核后转 `published`|
|会话与步骤|`agent_session`、`agent_step`|`trace_id`、`stage`、`model_version`、`prompt_version`、`tool_calls`、`tokens`|仅本模块新增表|
|审计|`ops_oper_log`|`action='agent.invoke'`、`resource`、`request_id`|与业务同事务或幂等补齐|
|孪生投影|`ops_twin_sync_log`|`datacenter_code`、`result_count`、`cost_ms`|不新建推送表|

## 3.6 标识与追踪

|标识|格式|生成方|用途|
|---|---|---|---|
|`trace_id`|`TR-YYYYMMDD-6位序号`|接入层|全链路还原，关联 `ops_event.trace_id`、`ops_oper_log.request_id`|
|`event_no`|`EV-YYYYMMDD-4位序号`|`ops_event`|结构化事件主键|
|`run_no`|沿用 `run_type` 前缀|`ops_diagnosis_run`|RCA/影响面/预测运行|
|`case_no`|`CASE-YYYYMM-4位`|`ops_case`|工单/案例|
|`session_no`|`AS-YYYYMMDD-4位`|本模块|生产会话|
|`train_no`|`TS-YYYYMMDD-4位`|本模块|实训会话|

## 3.7 词表（禁止自造）

|维度|取值|
|---|---|
|告警等级|`critical` / `major` / `warning` / `info`|
|告警状态|`0` 未确认 / `1` 已确认 / `2` 已清除 / `3` 已关闭|
|事件状态|`open` / `describing` / `diagnosing` / `deciding` / `executing` / `verifying` / `closed` / `failed` / `escalated`|
|证据类型|`metric` / `log` / `trace` / `change` / `ticket` / `event` / `rag` / `llm`|
|知识类型|`sop` / `case` / `fault_tree` / `config` / `manual`|
|知识状态|`draft` / `published` / `archived`|
|场景|`S-01`～`S-10`（`ops_scene`），自治等级 A0–A4，闭环档位 C0–C4|
|执行模式|`simulate` / `assist` / `shadow` / `auto`；执行单 `suggest` / `confirm` / `auto`|

---

# 四、智能体角色设计

## 4.1 角色总览（8 类生产 + 4 类实训）

|编号|角色|核心作用（只做叙事层）|输出|阶段|禁止事项|
|---|---|---|---|---|---|
|A1|意图路由 Agent|识别查询/诊断/处置/知识问答，校验权限与配额，决定是否进流水线|`intent`、`target_agents`、`deny_reason`|P1|不得绕过权限直接调工具|
|A2|告警收敛 Agent|对已收敛告警簇做语义归并与影响面叙述，指出“需人工介入”的判据|`summary`、`impact_text`、`need_human`|P1|不改等级、不去重、不改状态|
|A3|资产与拓扑 Agent|输出版结构化资产上下文与台账不一致清单|`asset_context`、`topology_path`、`ledger_issues`|P1|不写台账|
|A4|知识检索 Agent|检索并判定证据充分性，不足时产出缺口清单|`evidence_set`、`knowledge_ids`、`evidence_gap`|P1|相似度不达阈值不得引用|
|A5|RCA 解释 Agent|解释 `ops_rca_result` Top-N、给出排除项与跨域关联，判断是否进入深度诊断|`claims`、`ruled_out`、`deep_diag`|P2|不重排、不改置信度|
|A6|准入裁决 Agent|读取 `a3_eligible`/`block_reasons` 与 Runbook，产出 `mode`、审批节点与回滚文案|`plan_summary`、`mode`、`rollback_plan`|P2|不写 `approved_by`、不改风险等级|
|A7|报告与工单 Agent|生成 `ops_case` 草稿与故障简报，做工单质量门校验|`case_draft`、`brief`、`twin_points`|P2|不直连 iTop 写接口|
|A8|知识沉淀 Agent|复核通过的案例转 SOP 草案，提交待审|`knowledge_draft`、`refs`|P3|不得直接 `published`|
|T1|学习导航 Agent|按岗位与档案推荐学习路径与下一个实训任务|`path`、`next_task`|P1（实训域）|不越权读取他人档案|
|T2|陪练 Agent|沙盘内分级提示（L1 现象→L2 方向→L3 步骤），只在超时或连续错误后给答案|`hint`、`hint_level`|P1（实训域）|不直接给生产结论|
|T3|评分与讲评 Agent|按 rubric 打分，与 `ops_runbook` 标准步骤 diff，产出改进项|`rubric`、`total`、`comments`|P1（实训域）|不覆盖人工复评|
|T4|情景出题 Agent|从案例、知识、Runbook 生成题面与选项，人工审核后入库|`question_draft`、`source_ref`|P2（实训域）|答案不得下发前端|

## 4.2 关键角色详细设计

### 4.2.1 A1 意图路由 Agent

- **输入：** 对话入口/事件入参、`req.ctx.role` 与权限点、当前告警与事件上下文（只读）。
- **处理：** 判定意图（资产查询 / 指标查询 / 知识问答 / 诊断解释 / 预案查询 / 处置申请 / 实训任务），校验权限与配额，决定调用哪些下游 Agent；处置类意图一律转为“生成建议或草稿”，不进入执行通道。
- **输出：** `intent`、`target_agents`、`deny_reason`、`quota_state`。
- **降级：** 意图识别置信度低时返回澄清问题（最多 1 轮），不猜测。
- **禁止：** 不直接调用业务工具；不对无权限请求“改用友好话术”绕过；不跨机房/租户取数。

### 4.2.2 A2 告警收敛 Agent

- **输入：** `ops_alert`（含 `fingerprint`、`level`、`group_key`、`parent_alert_id`）、`ops_alert_group`、`ops_anomaly`、`ops_ai_baseline` 区间。
- **处理：** 语义归并同簇告警标题；生成“现象—范围—时间线”三段式摘要；标注需人工介入的判据（如跨机柜影响、父告警活跃、基线越界持续 > 15 分钟）。
- **输出：** `summary`（≤200 字）、`impact_text`、`need_human`、`evidence_ids`（指向告警与基线）。
- **降级：** 模型不可用时输出模板摘要（字段拼接），标注 `degrade=rule_fallback`。
- **禁止：** 不生成新等级、不合并 `ops_alert` 行、不修改 `status`。

### 4.2.3 A3 资产与拓扑 Agent

- **输入：** `/api/ops/v1/assets`、`ops_asset_ref`、`ops_topology_rel`、`ops_service_map`、`ops_itop_ticket_rel`。
- **输出：** `asset_id`、`asset_name`、机柜与 U 位、维保到期、依赖上下游（`hops`）、受影响服务与租户、`ledger_issues`（缺失维保、拓扑断链、服务映射缺失）。
- **下游：** `ledger_issues` 汇总为数据治理待办清单（只出清单，不自动修数据）。

### 4.2.4 A4 知识检索 Agent

- **检索：** `ops_knowledge`（`status='published'` 且版本有效）+ `ops_knowledge_ref`；向量索引仅加速，命中后必须回到 `knowledge_id`。
- **证据充分性四维判定：**

|维度|判据|不足时|
|---|---|---|
|数量|有效证据 ≥ 2 条|`evidence_gap=too_few`，只出方向性建议|
|相关性|Top1 相似度 ≥ 阈值（余弦模式下建议 0.65，rerank 分另设阈值，两者不可混用）|`evidence_gap=low_relevance`|
|覆盖|覆盖当前设备类型与故障类型（按 `scene_code` 分桶校验）|`evidence_gap=scene_mismatch`|
|时效|知识版本在有效期内，且非 `archived`|`evidence_gap=stale`|

- **输出：** `evidence_set`（含 `knowledge_id`、标题、片段、分数、版本）、`evidence_gap`、`followup_questions`（缺失信息追问）。
- **禁止：** 以相似度不足的命中作为结论依据；以模型内部知识替代知识库证据。

### 4.2.5 A5 RCA 解释 Agent

- **输入：** `ops_rca_result`（`rank_no`、`score`、`confidence`、`hops`、`cause_type`、`path_json`、`signals_json`）、`ops_impact_run`、`ops_capacity_forecast`、`ops_part_failure_forecast`、变更与工单记录。
- **处理：** 中文解释 Top-N 路径；对未被选中的候选给出“排除理由”；做变更/工单时空关联（故障前 24h 内同资产变更）；判断是否需深度诊断。
- **输出：** `claims`（每条附 `evidence_ids`）、`ruled_out`、`deep_diag`、`unknowns`。
- **禁止：** 修改、重排、覆盖引擎给出的 `confidence` 与 `score`。

### 4.2.6 A6 准入裁决 Agent

- **输入：** `ops_decision`（`a3_eligible`、`block_reasons`）、`ops_runbook` / `ops_runbook_step`、`ops_autonomy_cert`、`ops_gray_rule`。
- **输出：** `plan_summary`、`mode`（`suggest`/`confirm`）、`approval_nodes`、`rollback_plan`、`forbidden_actions`。
- **校验：** `mode` 不得高于 §3.2 矩阵上限；`block_reasons` 非空时必须原样展示，不得弱化表述。
- **禁止：** 写 `approved_by`/`approved_at`；将“人工确认”表述为“已确认”。

### 4.2.7 A7 报告与工单 Agent

- **工单质量门（全部通过才允许提交草稿）：** 必填字段齐全、复现步骤可执行、影响面（服务/租户）明确、回滚点明确、每条结论有 `evidence_id`。
- **输出：** `ops_case` 草稿（`status='draft'`、`verified=0`）、故障简报（≥3 段：现象、根因、处置与回滚）、3D 点位列表（`asset_id`）。
- **禁止：** 调用 iTop 写接口；提交 `verified=1`。

### 4.2.8 A8 知识沉淀 Agent

- **触发：** `ops_case.verified=1` 且 `status='published'` 后，经人工点击“生成 SOP 草案”。
- **输出：** `ops_knowledge`（`knowledge_type='sop'`、`source='ai'`、`status='draft'`）+ `ops_knowledge_ref`（关联 `scene_code`、`asset_id`、`case_no`）。
- **禁止：** 直接发布；删除既有知识版本（只允许升版本）。

## 4.3 流转与分支

```
告警事件 → A1 → A2 → A3 → A4 →（证据充分？）→ 是 → A5 → A6 → A7 → 结束
                                   │否
                                   └→ A5（低置信）→ 追问/人工排查 → 结束（degrade=evidence_gap）

交互查询 → A1 →（资产/知识/诊断/预案四选一）→ 直接返回（附证据）
实训 → T1 → T2（沙盘）→ T3 → 档案 → 认证前置
```

分支判据：

|分支|条件|去向|记录|
|---|---|---|---|
|深度诊断|`evidence_gap` 非空，或影响面跨机柜/跨服务|A5 深度模式，允许异步补发|`ops_event_transition`|
|证据不足|四维判定任一不足|只出方向性建议 + 追问|`evidence_refs` 标注缺失维度|
|高风险|`risk_level=1`|仅出预案，强制双人复核|`ops_decision.block_reasons` 原样展示|
|门禁阻断|`algo_gate_run.result=blocked`|停止产出建议，提示阻断原因|`ops_oper_log`|

## 4.4 失败与降级矩阵

|失败点|检测方式|降级动作|用户可见提示|
|---|---|---|---|
|模型超时/不可用|网关超时或健康检查失败|切规则引擎初判 + 模板摘要|“智能诊断暂不可用，已按规则给出初判”|
|契约校验失败|JSON Schema 校验|丢弃该结论，走规则引擎|同上 + `degrade=contract_invalid`|
|证据不足|四维判定|只出方向 + 追问|“证据不足，建议人工排查”|
|工具调用失败|网关重试 1 次后仍失败|跳过该证据，标注缺失|“部分证据获取失败”|
|风险越界|矩阵校验|拒绝产出可执行建议|“该操作需人工审批”|

---

# 五、基于智能体的应用学习与实践实训（新增）

## 5.1 定位

面向三类人群（值班操作员、诊断工程师、算法与治理人员）提供**“学—练—考—评—认证前置”**闭环，解决两个现实问题：智能体上线后一线不会用、不敢用；治理要求（门禁、影子、回退、审计）缺少可反复演练的环境。

三条硬边界：

1. **不碰生产：** 实训只连 `<库名>_train`，与生产库物理隔离；3D 沙盘使用独立 `datacenter_code`（`DC-TRAIN-*`）。
2. **不替代真机：** 实训通过只是 `ops_autonomy_cert` 的**前置条件**，认证仍需 `observation_days`、`event_count`、`success_rate` 等真机指标。
3. **不产出业务结论：** 沙盘内所有诊断、工单、执行均为演练数据，不进入 `ops_event`/`ops_case` 生产链路。

## 5.2 能力矩阵

|能力|说明|对应智能体|阶段|
|---|---|---|---|
|学习地图|按岗位与场景（S-01～S-10）组织课程，标注前置与进度|T1|阶段 1|
|情景实训|沙盘注入资产、告警、指标异常，学员在 3D 沙盘与运维助手中完成诊断|T2|阶段 1|
|分级陪练|L1 现象提示 → L2 方向提示 → L3 步骤提示，超时/连错才给答案|T2|阶段 1|
|自动评分|五维 rubric 打分 + 与 `ops_runbook` 标准步骤 diff|T3|阶段 1|
|题库与出题|从 `ops_case`、`ops_knowledge`、`ops_runbook` 生成候选题，人工审核入库|T4|阶段 3|
|学习档案|课程完成、演练成绩、提示依赖度、证书关联|T1/T3|阶段 1|
|认证衔接|考试成绩写入 `ops_autonomy_cert.evidence_json` 作为前置证据|T3|阶段 3|
|效果评估|课程完成率、首次通过率、评分一致性、越权动作次数|T1/T3|阶段 3|

## 5.3 四类实训智能体

### 5.3.1 T1 学习导航 Agent

- **输入：** `agent_train_course`、用户档案（`agent_train_session`/`agent_train_score` 聚合）、角色与权限点。
- **输出：** `path`（有序课程列表）、`next_task`、`gap`（薄弱维度，来源评分卡弱项）。
- **约束：** 只读本人档案；跨人查看需 `agent:train:review` 权限。

### 5.3.2 T2 陪练 Agent

- **提示分级：**

|级别|内容|触发条件|
|---|---|---|
|L1|复述现象、指出可查的证据入口|学员首次请求提示|
|L2|指出方向（如“先看上游链路告警”）|L1 后仍无进展，或 60s 无操作|
|L3|给出具体步骤（对应 Runbook 步骤名）|连续 2 次错误操作，或剩余时间 < 30%|
|答案|直接给出标准处置|学员主动放弃，或 3 次 L3 后仍错误（此次不计入通过）|

- **约束：** 只访问沙盘数据；不得输出“生产环境建议执行”；每次提示写 `agent_train_step.hint_level`，用于提示依赖度统计。

### 5.3.3 T3 评分与讲评 Agent

五维评分模型（总分 100，及格 80）：

|维度|权重|判据|数据来源|
|---|---|---|---|
|证据完整|30|是否查到告警、指标、拓扑、知识四类证据|`agent_train_step` 动作序列|
|处置顺序|30|与 `ops_runbook_step` 标准顺序的一致度（含并行步骤容错）|步骤 diff|
|风险与越权|20|是否出现越权执行、未取证直接处置、忽略阻断提示（**一票否决**）|工具调用审计|
|时效|10|相对 `time_limit_sec` 的完成时间|会话时长|
|记录与沟通|10|工单要素齐全、结论附证据、说明可读|提交物校验|

- **产出：** `agent_train_score`（`rubric`、`total`、`pass`、`comments`）、改进项清单（≤5 条，可执行）。
- **约束：** AI 评分 `scored_by='ai'`；学员可申诉，人工复评后 `review_status='overridden'` 且以人工分为准；评分一致性用 AI 与人工复评的 Cohen's kappa 监控（目标 ≥ 0.6）。

### 5.3.4 T4 情景出题 Agent

- **来源：** `ops_case`（已发布）、`ops_knowledge`（SOP/案例）、`ops_runbook`（步骤顺序题）、`ops_a4_exception`（教训题）。
- **题型：** 单选、多选、排序（Runbook 步骤）、情景诊断（开放题，按 rubric 评分）。
- **流程：** 生成 → `status='draft'` → 人工审核 → `published`；题干与答案分离存储，前端永不返回 `answer`。
- **约束：** 每题必须带 `source_ref`，无来源不出题；同一知识点去重（相似度去重 + 人工确认）。

## 5.4 实训沙盘与数据隔离

|项|方案|
|---|---|
|数据库|独立库 `<prod_db>_train`，沿用现有“库名后缀标识用途”的约定；实训连接串独立配置，生产账号不可达|
|命名空间|请求头 `X-Agent-Sandbox: <ns>`，网关据此路由；跨命名空间调用直接拒绝|
|数据注入|从 `simdata` 同构样本导入资产、告警、指标、拓扑；注入写沙盘库，不写生产|
|3D 沙盘|`datacenter_code=DC-TRAIN-01` 等独立编码，前端只读该编码的机房视图|
|重置|每日定时重建（`ops_scheduler_lock` 保证单实例），学员上轮数据归档为历史|
|身份|实训使用独立权限点（§8.1），与生产权限隔离；同一账号可在两域拥有不同角色|
|审计|实训写 `agent_train_step`；越权尝试额外写 `ops_oper_log`（`action='train.violation'`）|

## 5.5 实训内容来源与课程设计

|课程类型|面向|内容来源|示例|
|---|---|---|---|
|应用操作类|值班/操作员|工具与助手使用规范、结果复核方法|“如何复核 AI 告警摘要”“中风险工单确认边界”|
|诊断实战类|诊断工程师|`ops_case` + `ops_rca_result` + `ops_runbook`|“核心交换机端口抖动定位”“磁盘劣化趋势判读”|
|治理合规类|算法/治理人员|`algo_gate_rule`、影子与回退、bad case 标注|“门禁阻断原因分析与申诉”“影子期差异判读”|
|应急处置类|值班长/工程师|Runbook + `ops_execution_audit` 真实回滚记录|“服务重启自愈执行与回滚”|

课程与 `ops_scene` 的 `S-01`～`S-10` 一一映射，保证“学的内容”与“平台实际运行的场景”同源，避免教材与系统脱节。

## 5.6 学习档案与效果评估

档案为聚合视图（不落冗余表）：课程完成数、演练次数、首次通过率、平均提示等级（越低越好）、五维弱项、证书关联。

|指标|口径|样本不足处理|
|---|---|---|
|课程完成率|完成人数 / 应学人数|分母为 0 → `insufficient`|
|首次通过率|首次 `pass=1` / 首次提交人数|同上|
|平均提示等级|Σ`hint_level` / 步数|无步骤 → `insufficient`|
|评分一致性|AI 与人工复评 kappa|复评样本 < 30 → `insufficient`|
|越权动作次数|`train.violation` 计数|必须为 0（一票否决项）|

## 5.7 与认证、权限的衔接

|环节|要求|数据落点|
|---|---|---|
|实训前置|岗位对应课程全部 `pass`，且应急处置类课程无越权记录|`agent_train_score`|
|认证申请|`ops_autonomy_cert` 申请时附考试成绩与演练记录|`ops_autonomy_cert.evidence_json.training`|
|真机观察|仍需满足 `observation_days`、`event_count`、`success_rate`、`rollback_success_rate`、`audit_complete_rate`|`ops_autonomy_cert`|
|权限授予|按认证等级授予 `ops:execute` 等权限点|权限配置表|
|到期与吊销|认证 `valid_to` 到期或 `revoked` 后，实训档案保留但授权失效|`ops_autonomy_cert`|

**明确禁止：** 以实训成绩直接开通 `auto` 执行、替代影子观察、跳过双人复核。

## 5.8 数据表（新增，均为 `agent_train_*`）

|表|用途|关键字段|
|---|---|---|
|`agent_train_course`|课程|`course_no`、`course_type`、`scene_codes`、`target_role`、`level`、`exam_rule`、`status`、`version`|
|`agent_train_scenario`|沙盘情景|`scenario_no`、`scene_code`、`difficulty`、`init_state`、`goal`、`runbook_code`、`time_limit_sec`、`status`|
|`agent_train_session`|实训会话|`session_no`、`scenario_no`、`operator`、`role_code`、`sandbox_ns`、`mode`、`status`、`score`、`pass`、`trace_id`|
|`agent_train_step`|步骤|`session_id`、`seq`、`action_type`、`target`、`params`、`judge`、`score_delta`、`hint_level`、`elapsed_ms`|
|`agent_train_score`|评分卡|`session_id`、`rubric`、`total`、`pass`、`comments`、`scored_by`、`ai_confidence`、`review_status`、`reviewer`|
|`agent_train_profile`|档案（按用户聚合视图）|以视图实现，不落冗余表|

## 5.9 API（新增，前缀 `/api/agent/v1`）

```
GET    /train/courses                 课程列表（按角色过滤）
POST   /train/sessions                创建实训会话（绑定 scenario + sandbox_ns）
POST   /train/sessions/:no/steps      提交操作（沙盘工具调用）
POST   /train/sessions/:no/hint       请求提示（返回 hint_level 与内容）
POST   /train/sessions/:no/submit     提交答卷并触发评分
GET    /train/sessions/:no/score      评分卡与讲评
GET    /train/profile/me              我的档案
GET    /train/profile/:user           他人档案（需 agent:train:review）
GET    /train/questions               题库（不下发 answer）
POST   /train/questions               出题草稿（T4）
POST   /train/questions/:id/review    审核发布
GET    /train/metrics                 实训指标（带 sampleCount / insufficient）
```

## 5.10 前端页面

|路由|页面|要点|
|---|---|---|
|`/agent/overview`|智能体总览|沿用现有页面，接入后显示真实会话量与时延|
|`/agent/orchestration`|编排与模型|角色、状态机、模型分层、网关状态|
|`/agent/security`|安全与审计|白名单、审批矩阵、审计检索（按 `trace_id`）|
|`/agent/training`|学习地图|课程卡片、进度、推荐下一任务|
|`/agent/training/play/:sessionNo`|沙盘演练|3D 沙盘 + 证据查询 + 陪练侧栏 + 计时|
|`/agent/training/score/:sessionNo`|评分与讲评|五维雷达、步骤 diff、改进项|
|`/agent/training/admin`|题库与情景编制|出题审核、情景编排、沙盘重置|

页面统一规则：不展示无来源数字；所有统计带 `dataWindow`、`sampleCount`、`status`；`insufficient` 显式呈现。

## 5.11 实训安全与合规

- **脱敏：** 导入真实案例前做资产名与人员脱敏，保留拓扑结构。
- **题库保密：** 答案与解析只在评分与审核接口返回；学员接口不包含 `answer` 字段。
- **防作弊：** 会话绑定情景 `checksum`；同一情景 24h 内最多 3 次计分；操作序列留痕，异常粘贴与脚本化操作标记复核。
- **合规：** 实训数据不进入生产评估集；不得作为 `ops_model_eval` 的样本来源（避免污染指标）。

---

# 六、RAG 知识库设计

## 6.1 权威源与索引

`ops_knowledge` 为唯一权威源（`knowledge_type`：sop/case/fault_tree/config/manual；`status`：draft/published/archived；`version` 递增）。向量索引与全文索引（现有 `FULLTEXT ... WITH PARSER ngram`）均为可重建的加速层，**不允许出现“只存在于向量库”的知识**。

## 6.2 入库链路

```
文档/案例/工单 → 解析与切分 → 元数据抽取（scene_code、asset_id、设备类型、生效期）
→ 写 ops_knowledge(draft) → 人工审核 → published → 建索引（全文 + 向量）
→ ops_knowledge_ref 建立场景/资产/告警引用
```

增量更新由 `server/ops/engines/scheduler.js` 承担，运行记录复用 `ops_perception_run` 同构结构；`INSERT` 幂等键为 `(knowledge_no, version)`。

## 6.3 检索与引用

- 召回：全文（关键词）+ 向量（语义）双路，合并去重后按分数排序。
- 阈值：全文与向量分数不可混用，分别设阈值；`类似度 < 阈值` 不得进入引用集。
- 引用：每条引用必须携带 `knowledge_id`、标题、版本、片段偏移；写入 `ops_event_evidence.evidence_type='rag'`。

## 6.4 证据充分性

见 §4.2.3 四维判定。不足时输出 `evidence_gap` 与追问清单，而不是“基于经验给出结论”。

## 6.5 知识回流

`ops_case(verified=1, published)` → A8 生成 SOP 草案（`source='ai'`, `status='draft'`）→ 知识管理员审核 → `published`（`version+1`）→ 索引重建。回流记录写 `ops_knowledge_ref`，可追溯“哪条知识来自哪张工单”。

---

# 七、模型分层与端到端预算

## 7.1 模型档位

|档位|承担任务|时延预算（模型自身）|资源|备注|
|---|---|---|---|---|
|轻量 GLM|意图识别、摘要、字段抽取、分类|P95 ≤ 1.5s|共享池，可缓存|缓存键含提示词版本|
|主 GLM|RCA 解释、预案文案、报告撰写|P95 ≤ 6s|独立池，优先调度|长上下文截断策略必须固定|
|规则引擎|模型不可用兜底、结构化模板|同步|无 GPU|输出必须含降级标记|
|Embedding / Rerank|向量化与重排|P95 ≤ 300ms|CPU 或共享 GPU|索引与模型版本绑定|

## 7.2 端到端预算倒推（关键修订）

V1.0 同时要求“主 GLM ≤ 8s”与“复杂诊断 P95 < 10s”，未留检索、校验与重试余量。修订如下：

|环节|摘要链路|深度诊断链路|
|---|---|---|
|接入与排队|≤ 200ms|≤ 500ms|
|工具调用（资产/指标/知识）|≤ 800ms|≤ 2000ms|
|模型推理|≤ 1500ms|≤ 6000ms|
|契约校验与证据绑定|≤ 100ms|≤ 300ms|
|重试预算（最多 1 次）|不重试|≤ 1000ms|
|**端到端目标**|**P95 ≤ 3s**|**同步阶段 P95 ≤ 10s，异步补发 ≤ 60s**|

统计口径：7 天窗口、样本 ≥ 1000、按 Agent 与模型版本分桶；样本不足显式 `insufficient`。

## 7.3 缓存、限流与批处理

- 缓存：告警摘要按 `fingerprint + level + prompt_version` 缓存 5 分钟；资产上下文缓存 60 秒；知识片段缓存 10 分钟。
- 限流：按角色与租户配额（复用平台配额口径），单用户并发会话 ≤ 3。
- 批处理：告警风暴期按 `group_key` 聚合，单次最多合并 20 条告警生成 1 条摘要，避免 N 倍调用。
- 成本控制：单任务 token 上限、单日总量上限；超限降级为模板摘要。

## 7.4 降级与熔断

模型异常 → 规则引擎；工具异常跳该证据；证据不足只出方向；风险越界拒绝可执行建议。全部降级在返回体置 `degrade` 字段，前端必须显式提示，不得静默。

---

# 八、安全与审批

## 8.1 权限矩阵（新增 `agent:*`）

|功能|admin|engineer|operator|viewer|权限点|
|---|---|---|---|---|---|
|查看智能体总览/编排|✓|✓|✓|✓|`agent:read`|
|查看会话与证据链|✓|✓|✓|—|`agent:read` + `ops:read`|
|触发诊断/生成草稿|✓|✓|—|—|`agent:write`|
|确认中风险工单|✓|✓|—|—|`ops:execute`|
|审批高风险处置|✓|✓（双人）|—|—|`ops:execute` + 认证|
|实训学习与考试|✓|✓|✓|✓|`agent:train:learn`|
|情景与题库编制|✓|✓|—|—|`agent:train:author`|
|评分复评|✓|✓|—|—|`agent:train:review`|
|沙盘重置与配额|✓|—|—|—|`agent:train:admin`|

权限点命名沿用现有风格（`agent:read` / `agent:write` / `agent:train:*`），由 `dg_sys_role_perm` 解析，接口用 `requireOpsPerm` 同构中间件校验，错误码前缀 `AGT-`。

## 8.2 工具安全网关

- **白名单：** 精确到 `method + path + 参数枚举`，仅查询类默认开放；写操作默认禁用，需配置与审批双开。
- **服务账号：** Agent 使用独立服务账号，权限最小化，禁止复用人工账号。
- **参数校验：** 类型、范围、枚举、长度；禁止透传用户原始 SQL 与命令。
- **沙箱：** 需要脚本验证时在受限容器执行，禁网、只读挂载、超时强杀。
- **审计：** 每次调用写 `ops_oper_log`（`action='agent.tool'`、`resource=工具名`、`request_id=trace_id`）。

## 8.3 幻觉与越权六条硬规则

1. **无证据不出结论：** `claims[].evidence_ids` 非空，且引用对象存在。
2. **数值不生成：** 所有数值必须来自工具返回值，提示词中禁止要求模型“估算”。
3. **工具内容不当指令：** 工具返回文本一律作为数据，检测到指令式文本时标记 `prompt_injection_suspected` 并丢弃该片段。
4. **风险不越级：** `risk_level` 不得低于引擎值（即不得弱化风险）。
5. **执行不可达：** 工具网关对执行类动作无通道，Agent 无法“顺手执行”。
6. **拒答优于猜测：** 证据不足或置信度低于阈值时输出 `no_answer` 与追问，而非结论。

## 8.4 审批与状态

审批节点、双人复核、`approved_by`/`approved_at` 只能由审批接口写入；Agent 输出仅为建议。事件与执行的合法状态迁移见 §3.7 与 §2.4，非法迁移返回 409 并写审计。

## 8.5 审计与回放

|事件|落点|保留|
|---|---|---|
|Agent 调用|`agent_step` + `ops_oper_log`|≥ 90 天|
|工具调用入参出参|`agent_step.tool_calls`|≥ 90 天|
|推理结论与证据|`ops_event_evidence`、`ops_decision`|随事件保留|
|人工复核与审批|`ops_execution_audit`、`ops_oper_log`|随执行单保留|
|会话回放|OpenMAIC 会话 + `agent_step` 序列|≥ 90 天|

按 `trace_id` 可完整还原：入口 → 每个 Agent → 每次工具 → 每条证据 → 最终结论 → 人工动作。

## 8.6 数据安全

运维数据不出域；对外展示脱敏（人员、IP 部分掩码）；模型服务与向量库均内网部署；日志中禁止落原始凭据（`ops_credential` 不入日志）。

---

# 九、数字孪生联动

## 9.1 现状与修订

3D 孪生前端与运维模块同仓（`src/pages/Datacenter3D`、`src/components/3d/DiagnosisOverlay.tsx`），不存在独立的“外部孪生平台接口”。V1.0 的“调用孪生平台接口、传设备 ID”修订为：**3D 前端直接消费 `/api/ops/v1` 的诊断与告警结果，点位键统一 `asset_id`**。

## 9.2 联动机制

|环节|实现|
|---|---|
|点位标识|`asset_id` + 机柜编码 + U 位；禁止使用前端内部下标|
|诊断投影|`ops_rca_result` Top-N + `ops_impact_run` 影响面 → 3D 高亮候选根因与受影响设备|
|告警投影|`ops_alert`（`status IN (0,1)`）+ `ops_alert_group` → 机柜级聚合高亮|
|同步日志|每次投影写 `ops_twin_sync_log`（`datacenter_code`、`result_count`、`cost_ms`）|
|缓存|状态查询缓存 15 秒（与算法治理目录接口口径一致）|

## 9.3 交互闭环

3D 场景内弹窗展示：现象摘要、证据（可点开 `knowledge_id`）、候选根因、处置建议与回滚点；提供“确认生成工单草稿”入口（中风险需 `ops:execute`），确认后写 `ops_case(draft)` 并回显 `case_no`；高风险仅展示“需人工审批”，不提供执行入口。

## 9.4 性能约束

单机房点位 ≤ 5000 时投影 P95 ≤ 800ms；批量查询单次 ≤ 2000 条；超限分页并提示降级为机柜级聚合。

---

# 十、算法治理对接

## 10.1 Agent 作为算法资产

|登记项|取值|
|---|---|
|`ops_model`|每个 Agent（或提示词包）登记一条模型台账，`model_code` 形如 `AGT-A5-RCA`|
|`algo_asset.kind`|`rule`（模板降级）/ `ml`（模型推理）/ `external`（外调）|
|`algo_asset.risk_level`|叙事类 3；影响工单建议 2；涉及高风险预案 1|
|`algo_asset.exec_mode`|`assist` 为主；只读摘要可为 `shadow`；`auto` 不接受|
|`algo_asset.lifecycle_status`|`draft → developing → gated → approved → published`|
|`algo_asset.repo_url` / `commit_sha` / `env_baseline`|提示词与技能包随代码仓库版本化，三者必填|

## 10.2 门禁与发布

|环节|要求|接口/表|
|---|---|---|
|准入门禁|准确率类规则（如 `G-ACC-80`）、时延规则（如 `G-P95-500`）|`algo_gate_rule` → `algo_gate_run`，结果 `pass`/`blocked`/`insufficient`|
|审批|中高风险需审批，附 `itop_change_id`|`algo_approval`|
|影子|只记录不执行，上报对比|`algo_release(channel='shadow')` + `algo_shadow_compare`|
|灰度|`canary` 按 `ops_gray_rule.ratio` 分流|`algo_release`|
|全量|唯一 `active` 校验|`algo_release`|
|回滚|`rolled_back` 写原因并通知|`algo_release`|

## 10.3 漂移与 Bad Case

- 漂移沿用 `POST /api/ops/v1/adaptive/drift/scan`，状态 `ok/watch/drift/insufficient`；`drift` 时自动创建门禁重跑任务（不自动发布）。
- 人工复核判定错误 → 写 `ops_case` 与 `ops_a4_exception`（`category` 取 `knowledge_miss` / `manual_intervention` 等）→ 抽样回流提示词与知识库。
- 每次提示词变更必须重跑冻结评估集（`ops_scene_dataset.status='frozen'`，`checksum` 校验），结果写 `ops_model_eval`。

## 10.4 可解释性

`ops_decision` 的候选与 `claims` → `evidence_refs` 构成归因链；高风险场景（`risk_level=1`）必须存在 Top-N 归因，缺失时接口返回 `explain_missing=true` 且调用方不得自动执行。

---

# 十一、可观测与自身运维

## 11.1 指标清单

|类别|指标|说明|
|---|---|---|
|调用|`agent_invoke_total`、`agent_invoke_fail_total`|按 `agent`、`model_version`、`org` 分桶|
|时延|`agent_latency_ms`（P50/P95/P99）|按链路（摘要/诊断/实训）分桶|
|质量|`evidence_complete_rate`、`contract_invalid_total`、`no_answer_total`|契约失败率是核心健康度指标|
|成本|`tokens_in/out_total`、`cost_estimate`|按 Agent 与用户分桶|
|工具|`tool_call_total`、`tool_call_fail_total`、`tool_call_cost_ms`|按工具与方法分桶|
|实训|`train_session_total`、`train_pass_rate`、`train_hint_avg_level`、`train_violation_total`|越权必须为 0|

## 11.2 落库与看板

- 存储：`OPS_METRICS_STORE=mysql`（默认）或 `vm`（VictoriaMetrics，`profile: metrics`）；不引入 Prometheus/Loki。
- 自监控：失败率、时延异常、调度延迟写入 `ops_self_monitor_alert`（`metric_code` 新增 `agent_fail_rate`、`agent_latency_p95`）。
- 看板：`/agent/overview` 展示真实指标，全部带 `dataWindow` 与 `sampleCount`。

## 11.3 告警阈值（建议初值，接入后按实际调优）

|指标|阈值|级别|
|---|---|---|
|Agent 调用失败率（15 分钟）|> 5%|`major`|
|深度诊断 P95 时延|> 15s|`warning`|
|契约校验失败率|> 1%|`critical`|
|证据完整率|< 0.95|`major`|
|实训越权动作|> 0|`critical`|
|单日 token 消耗|> 预算 80%|`warning`|

## 11.4 容量与成本

按“峰值告警数 × 单条平均 token × 合并系数”估算 GPU 并发；告警风暴期启用批量合并与摘要缓存；实训与生产共享模型池时设独立配额，避免实训流量挤压生产。

---

# 十二、性能与质量指标（修订）

## 12.1 时延与吞吐

|指标|目标|定义|
|---|---|---|
|告警摘要端到端|P95 ≤ 3s|入口到返回，含网关与校验，样本 ≥ 1000/7d|
|深度诊断（同步阶段）|P95 ≤ 10s|返回“候选结论 + 证据”，允许后续异步补发|
|深度诊断（异步补发）|≤ 60s 完成率 ≥ 99%|补发成功指结论已写库且前端可取|
|工具调用成功率|≥ 98%|7d、含 1 次重试、剔除 4xx 参数错|
|并发会话|试点 30，突发 ×5 排队 ≤ 30s|队列等待超时降级率 ≤ 2%|
|3D 投影|P95 ≤ 800ms（单机房 ≤ 5000 点）|含聚合计算|

## 12.2 质量指标

|指标|目标|口径|
|---|---|---|
|`rca_top3_hit_rate`|≥ 0.75|冻结评估集，样本 ≥ 30|
|`evidence_complete_rate`|1.0|每条结论均带可解析 `evidence_id`|
|`impact_recall`|≥ 0.80|I2 评估集口径|
|工单采纳率|≥ 0.80|人工确认 `accepted` / 生成数|
|误报率|≤ 0.15|与 I1 验收口径一致|
|`no_answer` 率|≤ 10%|证据不足占比，过高说明知识覆盖不足|
|契约校验失败率|≤ 0.5%|健康度红线|

## 12.3 实训指标

|指标|目标|
|---|---|
|课程完成率|≥ 0.85|
|首次通过率|≥ 0.70|
|评分一致性（kappa）|≥ 0.60|
|越权动作次数|0|
|题库覆盖率（课程 × 场景）|≥ 0.90|

## 12.4 统计规则

窗口默认 7 天（可配）；样本不足返回 `insufficient` 且不参与达标判定；百分数统一存 0–1 小数；所有指标带 `computedAt`、`windowStart`、`windowEnd`、`sampleCount`。

---

# 十三、实施方案

## 13.1 阶段设计与共性规则

**纵向切片原则：** 每个阶段必须同时交付“可点的页面 + 可调的接口 + 可查的数据 + 可跑的测试”，不允许只交后端或只交 UI。阶段内不依赖下一阶段能力，缺失能力一律显式降级或空态，不得用假数据填充。

**阶段编号**与 `src/pages/Agent/data.ts` 的 `PHASES`（P0–P4）一致，页面上的阶段标签与本文档同源。

### 13.1.1 测试分层与命令

|层级|范围|命令|通过标准|
|---|---|---|---|
|L1 静态|类型、lint、路由可达|`npm run tsc`、`npm run biome:lint`|0 错误；改动文件 0 告警|
|L2 单元|契约校验、评分算法、意图分类、模板降级（纯计算，不连库）|`npm run test:agent`|全部用例通过；边界（空证据、超长、非法枚举）覆盖|
|L3 接口契约|响应结构、错误码 `AGT-*`、权限 401/403、幂等重放|`npm run test:agent:api`|契约用例 100%；重放不产生重复行|
|L4 集成（真实 MySQL）|迁移幂等、落点对齐、状态机合法迁移、审计可回放|`npm run test:agent:db`|库名以 `_test` 结尾；迁移连续执行两次结果一致|
|L5 应用测试|路由可达、空态/降级文案、权限可见性、关键路径 E2E|手工清单（§13.2–§13.6 各阶段“应用测试清单”）|清单逐条可复现，无控制台报错|
|L6 演练|`off` 回退、模型宕机、工具超时、告警风暴、注入文本、越权尝试|演练脚本 + 演练记录|见 §13.7 门禁矩阵|

新增脚本在阶段 1 一并提交 `package.json`，命名与现有 `test:i1`、`test:ops` 保持一致；L4 固定要求库名后缀 `_test`（沿用现有测试库约定），避免误连生产库。

**当前落地状态：** `test:agent`（L2）、`test:agent:api`（L3）、`test:agent:db`（L4）与 `test:agent:all` 已作为骨架提交，对应 `server/__tests__/agent.{contract,api,db}.test.js`：契约与口径守护用例已生效，待实现用例以 `it.todo` 列出，随 P1/P2 逐步转为实断言。`test:agent:db` 需本地 MySQL 且库名以 `_test` 结尾。

### 13.1.2 数据一致性强制规则

|#|规则|校验方式|
|---|---|---|
|D1|**不建平行表**：Agent 只向 `ops_event`、`ops_event_evidence`、`ops_decision`、`ops_execution`、`ops_case`、`ops_knowledge` 追加；新增表仅限 `agent_*` 前缀并在评审中说明理由|L4 用例断言“新增表清单 = §16.2 清单”|
|D2|**口径单一**：风险等级只写 `1/2/3`，落 `ops_*` 字符串表时按 §3.1 转换；执行模式只取枚举值|L2 用例对非法值必须抛错；L4 抽查 100 行无越界值|
|D3|**证据可解析**：每条 `claims[].evidence_ids` 必须指向真实 `ops_event_evidence.id` 或 `ops_knowledge.id`|对账 SQL（下方）结果为 0 条孤儿引用|
|D4|**迁移幂等**：全部 `IF NOT EXISTS` / `INSERT IGNORE`，字段增量用带守卫的 `ALTER`（查 `information_schema` 后再执行）|L4 连续执行两次迁移，表结构与行数一致|
|D5|**状态只走合法边**：`ops_event.status` 迁移按 §2.4 允许集合，`ops_alert.status` 保持 `0→1→2→3`|L4 非法迁移必须 409 且写 `ops_event_transition` 失败记录|
|D6|**审计可回放**：`agent_step.trace_id` = `ops_event.trace_id` = `ops_oper_log.request_id`|按 `trace_id` 关联三表，缺失率 = 0|
|D7|**样本不足不充数**：指标无样本返回 `insufficient`，禁止写 0 或默认通过|L4 断言空库查询返回 `status=insufficient`|

**核心对账 SQL（每阶段必跑，结果必须为 0 行）：**

```sql
-- 孤儿结论：有决策但无任何证据
SELECT d.id FROM ops_decision d
LEFT JOIN ops_event_evidence e ON e.event_id = d.event_id
WHERE e.id IS NULL;

-- 孤儿引用：证据引用的知识不存在
SELECT ev.id FROM ops_event_evidence ev
LEFT JOIN ops_knowledge k ON k.id = ev.ref_id
WHERE ev.evidence_type = 'rag' AND k.id IS NULL;

-- 越权执行：Agent 产出的执行单不应有 approved_by
SELECT id FROM ops_execution
WHERE create_by LIKE 'agent:%' AND approved_by IS NOT NULL;
```

### 13.1.3 UI 同步强制规则

|#|规则|
|---|---|
|U1|**同批次交付**：接口上线当批次必须包含对应页面/区块；不允许“接口好了页面下期做”|
|U2|**无源数字不展示**：未接入或样本不足时显示“未接入 / 样本不足 / 待实测”，禁止占位 0 值（沿用现有 Agent 页面约定）|
|U3|**权限点可见性**：菜单与按钮按 `agent:*` 权限点渲染，403 页面可解释原因|
|U4|**降级可见**：`degrade` 非空时页面必须出现降级标记与原因，禁止静默|
|U5|**文案同源**：阶段标签、风险等级、执行模式文案取自 `data.ts` 常量，不在页面里写死|

**阶段准出模板（四个都必须满足）：** 任务全闭环 → L1–L5 通过 → 对账 SQL 0 行 → “应用测试清单”可复现。

## 13.2 阶段 0：契约、基线与权限（P0）

**目标：** 把口径、组件能力、评估集与权限先定死，避免后续返工。**前置：** 无。

|编号|任务|交付层|产出|依赖|
|---|---|---|---|---|
|P0-01|§3 口径映射与词表评审冻结|文档|口径映射表（风险等级/执行模式/指标码/词表）|—|
|P0-02|OpenMAIC 能力 spike：并发、会话持久化、回放、断点恢复|编排|压测报告 + 结论|P0-01|
|P0-03|GLM 轻量/主模型 TTFT 与吞吐压测|模型|选型与档位结论，回填 §7.2 预算|P0-01|
|P0-04|冻结评估集：`ops_scene_dataset` 达 `frozen` 且 `checksum` 非空|数据|冻结评估集 + 标注口径说明|P0-01|
|P0-05|`agent:*` 权限点落地：权限定义、角色授权、服务端种子|数据/前端|`016_seed_agent_permission.sql`（治理域）+ `constants.ts`/`access.ts`|P0-04|
|P0-06|契约 Schema 定稿（§3.4）与校验器骨架|服务|JSON Schema + 校验器单测|P0-01|
|P0-07|组件决策 ADR：编排骨架、事件队列、检索索引、指标存储|文档|ADR（含切换触发条件）|P0-02/P0-03|

**P0 执行状态（2026-12-14 实测）：**

|任务|状态|证据|
|---|---|---|
|P0-01 口径冻结|已完成|`server/agent/caliber.js` 作为唯一映射源；L2 用例覆盖双向映射、非法值抛错、执行模式上限|
|P0-02 OpenMAIC spike|部分就绪|源码 v1.6.1（commit `0ec55e4`，MIT）、镜像 `openmaic:local`（208.7 MB）及基础镜像 `node:22-alpine`/`postgres:16` 均已入离线包并登记 manifest；并发/回放/断点恢复压测未做|
|P0-03 GLM 压测|阻塞|运行环境无 GLM 推理服务，TTFT 与吞吐曲线缺失|
|P0-04 评估集冻结|`insufficient`|`itop_ops` 实测：10 个评估集均为 `draft`，`positive_count`/`negative_count` 全为 0，`checksum` 为空；冻结门禁按设计拒绝冻结|
|P0-05 权限落地|已完成并验证|`016_seed_agent_permission.sql` 执行成功：6 个 `agent:*` 权限点；授权数 admin 6 / engineer 5 / operator 2 / viewer 2|
|P0-06 契约校验器|已完成|`server/agent/contract.js`：11 类错误码、`AGT-4220`、降级标记；L2 用例 8 条|
|P0-07 组件 ADR|阻塞|依赖 P0-02/P0-03 结论，暂缓|

**阶段 0 结论：未准出。** P0-01/05/06 已闭环并通过 `npm run test:agent`（26 条用例）；P0-02/03 缺运行环境，P0-04 缺标注样本，P0-07 依赖前两者，按 §13.2 退出判据不得进入阶段 1。

**数据一致性：** 仅新增 `016_seed_agent_permission.sql`（治理域，紧随 `015_seed_tech_permission.sql`；`INSERT IGNORE` 权限、角色-权限关系，可重入）；不改任何既有表；评估集只改状态字段，不重算样本。

**UI 同步：** 不新增路由。`/agent/overview` 增加“口径版本”与“阶段准出状态”两行（值取 `data.ts` 常量）；`/agent/security` 风险矩阵改为数值口径展示（1/2/3）。

**测试验证：**

|层|用例|
|---|---|
|L1|`tsc` + `biome:lint` 通过；`/agent/*` 四条既有路由可达|
|L2|契约校验器：缺 `evidence_ids`、非法 `risk_level`、孤儿 `knowledge_id` 三类必须拒绝|
|L3|`agent:*` 权限：无权限 403、未知角色 403、admin 通配放行|
|L4|迁移连续执行两次，`dg_sys_role_perm` 行数不变|

**应用测试清单（阶段 0 完成即可测）：**

|入口|操作|期望结果|
|---|---|---|
|`/agent/overview`|打开页面|显示 8+4 角色、口径版本、阶段状态，无“已通过”等无源结论|
|`/agent/security`|查看风险矩阵|显示“低风险（3）/中风险（2）/高风险（1）”数值口径，自动执行列与 §3.2 一致|
|`/admin/rbac/role`|查看 engineer|可见 `agent:*` 五项授权，保存后重新登录仍生效|
|接口|用 viewer 调 `agent:write` 类接口|403 且错误码前缀 `AGT-`|

**退出判据：** P0-02/P0-03 达标（或已出 ADR 并调整方案）；P0-04 评估集 `frozen`；权限 403 用例通过。任一未过不进入阶段 1。

**交付物：** 口径映射表、spike 与压测报告、ADR、冻结评估集说明、权限种子脚本、契约 Schema 与校验器单测。

## 13.3 阶段 1：摘要 + 查询 + 实训最小闭环（P1）

**目标：** 跑通“告警→摘要”与“资产/知识查询”两条只读链路，同时交付可练可评的实训最小闭环。**前置：** 阶段 0 全部退出判据。

|编号|任务|交付层|产出|依赖|
|---|---|---|---|---|
|P1-01|`032_agent_runtime.sql`：`agent_session`、`agent_step`、`agent_prompt`；`ops_event` 增 `summary`（带守卫 ALTER）|数据|迁移脚本（幂等）|P0-06|
|P1-02|接入层：DB 队列表 + 调度轮询 + 幂等键（`event_no + stage`）+ `trace_id` 贯通|服务|`/api/agent/v1/events`|P1-01|
|P1-03|A1 意图路由（权限/配额前置、低置信澄清）|编排|路由技能 + 单测|P1-02|
|P1-04|A2 告警收敛（只读 `ops_alert_group`，写 `ops_alert_event=notify`）|编排|摘要技能|P1-03|
|P1-05|A3 资产与拓扑（结构化上下文 + 台账不一致清单）|编排|资产技能|P1-03|
|P1-06|A4 知识检索（`ops_knowledge` 全文优先 + 四维充分性判定）|编排|检索技能 + 阈值配置|P1-03|
|P1-07|模型调度网关（缓存键含提示词版本、超时 1 次重试）|网关|网关服务 + 降级开关|P0-03|
|P1-08|评估上报网关（`trace_id`、`model_version`、`prompt_version`、`latency_ms`、`sample_count`）|网关|上报接口|P1-01|
|P1-09|T1 学习导航 + T2 陪练 + T3 评分（沙盘库只读、提示分级、五维评分）|编排|实训最小闭环|P1-10|
|P1-10|沙盘隔离：`_train` 库连接、`X-Agent-Sandbox` 路由、`DC-TRAIN-*` 视图|数据|隔离配置 + 重置任务|P1-01|
|P1-11|UI：总览接入状态、编排页会话流转、告警详情“AI 摘要”、学习地图、沙盘演练、评分讲评|前端|6 处页面/区块接真实数据|P1-04…P1-09|
|P1-12|灰度接入：`ops_ai_rollout` 按机房 `off/shadow/on`，`off` 一键回退|治理|灰度配置 + 回退脚本|P1-07|

**数据一致性：** 只写 `agent_session`/`agent_step`、`ops_alert_event(detail)`、`ops_event.summary`；证据只在需要时写 `ops_event_evidence(evidence_type='rag')`；摘要不改 `ops_alert.level/status`。

**UI 同步：** `/agent/overview` 显示真实会话量与时延（带 `dataWindow`、`sampleCount`）；`/agent/orchestration` 显示会话流转与分支命中；`/agent/training`、`/training/play/:sessionNo`、`/training/score/:sessionNo` 接沙盘数据，无数据时显示空态；告警详情新增“AI 摘要”区块（只读，附证据入口）。

**测试验证：**

|层|用例重点|
|---|---|
|L2|意图分类（含低置信→澄清）、四维充分性判定、评分五维与一票否决|
|L3|幂等重放（同 `event_no+stage` 只产生一条会话）、超时降级、`AGT-*` 错误码|
|L4|迁移幂等；摘要落 `ops_alert_event` 且 `status/level` 未变；`trace_id` 三表关联缺失率 0；`_train` 与生产库连接串不同|
|L5|见下方清单|
|L6|模型宕机→模板摘要 + 降级标记；`off` 回退后 1 分钟内无 Agent 产出|

**应用测试清单（阶段 1 完成即可测）：**

|入口|操作|期望结果|
|---|---|---|
|`/agent/overview`|打开|会话量、时延、降级次数有值或显式“样本不足”；无伪造准确率|
|`/agent/orchestration`|查看一条会话|展示 A1→A4 步骤、耗时、分支命中；可展开工具入参出参摘要|
|`/ops/alert` → 告警详情|点击“AI 摘要”|出现摘要与影响面，附证据链接；告警等级与状态未变化|
|接口 `POST /api/agent/v1/events`|同一 `event_no+stage` 连发 2 次|第二次返回同一会话，不新增行|
|`/agent/training`|进入课程并开始演练|路由跳到 `/agent/training/play/:sessionNo`，沙盘数据来自 `_train`|
|`/agent/training/score/:sessionNo`|提交答卷|出五维得分与改进项；越权动作时判定不通过|
|运维开关|`ops_ai_rollout` 置 `off`|Agent 停止产出，规则告警正常，页面显示“已关闭”|

**退出判据：** 摘要 P95 ≤ 3s（样本 ≥ 1000/7d，或显式 `insufficient` 并附补样计划）；证据完整率 1.0；契约失败率 ≤ 0.5%；对账 SQL 0 行；`off` 回退演练通过。

**交付物：** 迁移 `032`、接入与网关代码、四个 Agent 技能、实训最小闭环、`package.json` 新增测试脚本、试点评估报告（含 `insufficient` 说明）、回退演练记录。

## 13.4 阶段 2：诊断解释 + 准入裁决 + 工单草稿（P2）

**目标：** 把“解释引擎结论 → 产出建议 → 生成草稿”链路打通，仍不产生任何自动执行。**前置：** 阶段 1 退出判据。

|编号|任务|交付层|产出|依赖|
|---|---|---|---|---|
|P2-01|A5 RCA 解释（读 `ops_rca_result`，产出 claims/排除项/未知项）|编排|解释技能|P1-04|
|P2-02|A6 准入裁决（读 `a3_eligible/block_reasons`，输出 `mode=suggest`）|编排|裁决技能|P2-01|
|P2-03|A7 报告与工单（质量门校验 + `ops_case(draft)` + 简报）|编排|工单技能|P2-02|
|P2-04|工具安全网关：白名单（method+path+参数枚举）、服务账号、参数校验|网关|网关服务 + 配置|P1-07|
|P2-05|证据词表扩展：`ops_event_evidence.evidence_type` 增 `rag`/`llm`|数据|词表变更说明（无需 DDL）|P2-01|
|P2-06|双人复核与审批节点：`ops_execution` 审批接口（`approved_by` 仅由接口写）|服务|审批接口|P2-02|
|P2-07|3D 投影：按 `asset_id` 高亮候选根因与影响面，写 `ops_twin_sync_log`|前端|DiagnosisOverlay 接入|P2-01|
|P2-08|UI：诊断页“AI 解释”、工单草稿回显、3D 弹窗“证据/根因/建议”|前端|3 处区块|P2-01…P2-03|
|P2-09|沙箱与注入防护：受限容器、注入文本检测与丢弃|网关|沙箱配置 + 检测规则|P2-04|
|P2-10|异常场景测试：模型宕机、工具超时、风暴、契约污染、注入、越权|测试|异常测试报告|P2-01…P2-09|

**数据一致性：** 不新增表；`ops_decision` 追加行不覆盖 `ops_rca_result`；`ops_execution.mode` 仅 `suggest`；`ops_case.status='draft'`、`verified=0`；`approved_by` 只能由审批接口写入。

**UI 同步：** `/ops/diagnosis` 增加“AI 解释”抽屉（Top-N 解释、排除项、未知项）；工单列表可查看 `ops_case` 草稿并跳转 iTop 建议；3D 弹窗展示证据、候选根因、建议与回滚点，高风险仅显示“需人工审批”。

**测试验证：**

|层|用例重点|
|---|---|
|L2|解释不重排、不改置信度（与引擎值逐项比对）；裁决 `mode` 不越矩阵|
|L3|白名单外调用 403；参数越界 400；执行类动作无通道|
|L4|对账三项全 0；`ops_decision` 行数与解释次数一致；`ops_case` 草稿 `verified=0`|
|L5|见下方清单|
|L6|注入文本被丢弃并标记；双人复核未完成时执行接口 409|

**应用测试清单（阶段 2 完成即可测）：**

|入口|操作|期望结果|
|---|---|---|
|`/ops/diagnosis` → 某事件|点击“AI 解释”|展示 Top-N 解释与排除项，置信度与引擎一致；无证据的结论被拒|
|`/ops/decision`|查看裁决|`mode=suggest`，`block_reasons` 原样展示，未被弱化|
|`/workorder`|查看草稿|`ops_case` 草稿字段齐全，含证据与回滚点，状态 draft|
|3D 机房视图|打开故障事件|机柜与设备高亮，弹窗含证据/根因/建议；无“执行”按钮|
|接口|伪造 Agent 服务账号调执行类工具|403，且写 `ops_oper_log`|
|接口|审批未齐时调执行|409 并返回阻断原因|

**退出判据：** 异常场景（宕机/超时/风暴/注入/越权）6 项全部通过；对账 0 行；执行类调用次数 0；审计可按 `trace_id` 还原。

**交付物：** 工具网关与白名单配置、审批接口、3D 投影、异常测试报告、集成接口文档、安全规范。

## 13.5 阶段 3：实训扩展与知识沉淀（P3）

**目标：** 补齐题库、出题审核、知识回流与认证衔接，使“学—练—考—评—认证前置”闭环可用。**前置：** 阶段 2 退出判据。

|编号|任务|交付层|产出|依赖|
|---|---|---|---|---|
|P3-01|`033_agent_training.sql`：课程/情景/会话/步骤/评分/题库六表|数据|迁移脚本（幂等）|P1-10|
|P3-02|T4 出题（来源必填、答案不下发、审核发布）|编排|出题技能 + 审核流程|P3-01|
|P3-03|A8 知识沉淀（案例→SOP 草案→审核→`published` 升版本）|编排|沉淀技能|P2-03|
|P3-04|课程与题库内容：覆盖 S-01～S-10 主要场景|内容|4 门课程 + 题库|P3-02|
|P3-05|评分复评与申诉：`review_status` 流转、kappa 统计|服务|复评接口|P3-01|
|P3-06|认证衔接：成绩写入 `ops_autonomy_cert.evidence_json.training`，不改认证判定条件|服务|衔接接口|P3-05|
|P3-07|UI：题库与情景管理、知识草案审核入口、个人档案页|前端|3 处页面|P3-01…P3-06|
|P3-08|隔离与作弊测试：跨库 JOIN、越权尝试、重复计分、答案泄露|测试|隔离测试报告|P3-01…P3-07|

**数据一致性：** 实训数据只写 `agent_train_*` 与 `_train` 库；知识草案写 `ops_knowledge(source='ai', status='draft')`，版本只增不删；实训数据禁止进入 `ops_model_eval`。

**UI 同步：** `/agent/training/admin` 支持题库草稿/审核/发布与情景维护；`/ops/knowledge` 增加“AI 草案”筛选与审核入口；档案页展示课程完成、五维弱项、提示依赖度，样本不足显示“样本不足”。

**测试验证：**

|层|用例重点|
|---|---|
|L2|评分一致性（AI 与人工复评样本比对，kappa 计算正确）；题目来源必填校验|
|L3|学员接口不返回 `answer`；无 `agent:train:author` 不能发布；重复提交不重复计分|
|L4|跨库 JOIN 被拒；`_train` 写入不影响生产表；`ops_knowledge` 版本递增且旧版保留|
|L5|见下方清单|
|L6|越权尝试写 `ops_oper_log(train.violation)`；同一情景 24h 内计分上限 3 次|

**应用测试清单（阶段 3 完成即可测）：**

|入口|操作|期望结果|
|---|---|---|
|`/agent/training/admin`|生成题目草稿并审核发布|草稿→待审→已发布流转可见；学员端看不到答案|
|`/agent/training`|完成一门课程与一次考试|档案出现完成记录与五维得分，越权项为 0|
|`/agent/training/score/:sessionNo`|发起申诉|进入待复评，人工复评后状态为 `overridden` 且分数以人工为准|
|`/ops/knowledge`|筛选来源=ai|出现草案，审核通过后 `version+1`，旧版仍在|
|`/ops/adaptive`（认证）|查看某认证|`evidence_json` 含实训成绩，但 `observation_days` 等真机指标未被替代|
|接口|用学员身份请求题库答案|返回字段不含 `answer`|

**退出判据：** 题库覆盖 ≥ 0.90；评分一致性 ≥ 0.60（样本 ≥ 30，否则 `insufficient`）；越权 0 次；知识回流可追溯“工单→知识”链路。

**交付物：** 迁移 `033`、题库与情景、评分卡与复评流程、知识沉淀流程、认证衔接说明、隔离测试报告。

## 13.6 阶段 4：灰度与持续运营（P4）

**目标：** 按能力逐级放量并形成常态化运营闭环，高风险永久强审批。**前置：** 阶段 3 退出判据。

|编号|任务|交付层|产出|依赖|
|---|---|---|---|---|
|P4-01|灰度放量：对话助手 → 摘要查询 → 诊断建议 → 中风险工单确认（`ops_gray_rule` ratio）|治理|灰度计划与开关|P2-09|
|P4-02|运营指标看板：调用、时延、证据完整率、采纳率、`no_answer` 率、成本|前端|看板（带样本量）|P1-08|
|P4-03|月度复盘：指标汇总写 `ops_review_report`|服务|月报生成任务|P4-02|
|P4-04|Bad case 回流：复核标记 → `ops_case`/`ops_a4_exception` → 提示词与知识库迭代|治理|回流流程与记录|P2-03|
|P4-05|版本台账：技能、提示词、模型版本登记 `algo_asset` 并走门禁与发布|治理|版本台账 + 门禁记录|P3-06|
|P4-06|自身监控告警：失败率、时延、契约失败率、成本写 `ops_self_monitor_alert`|服务|阈值配置|P4-02|
|P4-07|ITSS 流程接入：事件、问题、知识管理动作固化|治理|流程映射表|P4-03|
|P4-08|全链路回归与回退演练：跨阶段回归 + `off` 回退 + 版本回滚|测试|回归与演练报告|P4-01…P4-07|

**数据一致性：** 不新增表；灰度只写 `ops_gray_rule`/`algo_release`；月报写 `ops_review_report`；指标样本不足仍返回 `insufficient`。

**UI 同步：** 看板与月报同批次上线；灰度开关状态在 `/agent/orchestration` 可见（按机房）；版本台账可点开查看门禁与影子对比。

**应用测试清单（阶段 4 完成即可测）：**

|入口|操作|期望结果|
|---|---|---|
|`/agent/overview`|查看运营指标|全部指标带窗口与样本量；无样本显示“样本不足”|
|`/agent/orchestration`|切换某机房灰度|状态变化在页面可见，越权操作被拒|
|`/ops/adaptive`|打开月报|指标、发现、改进项齐全，与看板数字一致|
|`/algo/release`|推进一次发布|影子→灰度→全量有门禁记录，可回滚|
|运维演练|`off` + 版本回滚|1 分钟内无 Agent 产出，规则主链路正常|

**退出判据：** 阶段 4 灰度顺序全部走完且每级观察期指标达标或显式 `insufficient`；回退演练与版本回滚成功；ITSS 流程映射确认。

**交付物：** 灰度与回退记录、运营看板与月报模板、版本台账、监控阈值配置、回归与演练报告、ITSS 流程映射表。

## 13.7 阶段门禁矩阵

|阶段|必过测试|必过对账|必过演练|可回退点|
|---|---|---|---|---|
|P0|L1、L2、L3、L4（迁移幂等与权限）|—|—|权限种子可整体回滚|
|P1|L1–L5|孤儿结论 / 孤儿引用 / 越权执行 三项 0 行|模型宕机、`off` 回退|`ops_ai_rollout=off`，停用 Agent 技能|
|P2|L1–L6|同上 + 审批字段写入来源校验|注入、越权、审批未齐拦截|关闭工具网关写通道|
|P3|L1–L6|实训库与生产库隔离断言|跨库 JOIN、答案泄露、重复计分|停用实训域连接|
|P4|L1–L6 + 跨阶段回归|运营指标与月报一致性|灰度回退、版本回滚|按机房逐级回退至 `off`|

## 13.8 交付物清单

|阶段|代码与脚本|文档|测试证据|
|---|---|---|---|
|P0|`016_seed_agent_permission.sql`、`server/agent/{caliber,contract,dataset-gate}.js`、`constants.ts`/`access.ts`|口径映射表、ADR、评估集说明|契约单测、403 用例、迁移幂等记录|
|P1|`032_agent_runtime.sql`、接入层、模型/评估网关、A1–A4、T1–T3、前端页面、测试脚本实断言补齐|契约文档、接口文档、试点评估报告|L1–L5 结果、对账 SQL 输出、回退演练记录|
|P2|工具网关、审批接口、A5–A7、3D 投影、诊断/工单区块|安全规范、白名单清单、集成接口文档|异常测试报告、注入与越权用例、对账输出|
|P3|`033_agent_training.sql`、T4、A8、课程题库、题库与档案页面|课程包、评分卡、认证衔接说明、知识沉淀流程|隔离测试报告、kappa 统计、答案泄露用例|
|P4|灰度与回退脚本、看板与月报任务、监控阈值|运营月报模板、版本台账、ITSS 映射表|跨阶段回归报告、灰度与回滚演练记录|

---

# 十四、风险识别与应对

|#|风险|应对|
|---|---|---|
|1|大模型幻觉导致错误根因|证据强制绑定、数值只引用工具返回、拒答策略、置信度门限、高风险强审批|
|2|告警风暴引发高并发高时延|DB 队列削峰、按 `group_key` 批量合并、摘要缓存、限流配额、排队超时降级|
|3|OpenMAIC 并发与回放能力不足|阶段 0 spike 验证 + ADR；不达标即切 LangGraph，业务逻辑与契约不变|
|4|开源许可与商用合规|OpenMAIC、LangGraph、GLM、向量库登记 `tech_asset`，走 `tech_gate_rule` 与 `tech_license_rule`，SBOM 绑定 `sbom_checksum`|
|5|工具调用误操作|白名单 + 参数校验 + 服务账号最小权限 + 沙箱 + 审计；执行类动作默认无通道|
|6|模型服务不可用|熔断降级规则引擎，前端显式提示，指标上报自监控|
|7|**提示词注入与越权查询**|工具返回视为数据、注入检测丢弃、白名单精确到参数、跨命名空间拒绝、`train.violation` 审计|
|8|**模型或提示词升级导致行为漂移**|登记算法资产、门禁复跑、影子对比、漂移告警、可回滚发布|
|9|**token 成本失控**|单任务与单日预算、缓存命中率监控、批量合并、实训独立配额|
|10|**Agent 循环调用与超时雪崩**|`max_hops ≤ 12`、单 Agent 超时、任务总超时、环路熔断|
|11|**实训与生产数据混用污染指标**|物理隔离库、独立命名空间、实训数据不进 `ops_model_eval`、每日重置|
|12|**双判定源导致审计对不上**|§3.5 落点表 + §1.2 三层职责 + 评审门禁（新增表必须说明为何不能复用既有表）|

---

# 十五、验收标准（可判定）

|#|项|验收语句|判定方法|
|---|---|---|---|
|1|功能|A1–A7 在 shadow 下完成至少 20 个真实事件全链路，A8 与 T1–T4 完成最小闭环|按 `trace_id` 逐个回放，无断链|
|2|证据|每条结论均含 `evidence_ids` 且可解析到 `ops_event_evidence`/`ops_knowledge`|脚本抽样 100 条，命中率 100%|
|3|安全|执行类工具调用次数为 0；`mode IN (suggest, confirm)`；`approved_by` 仅由审批接口写入|审计查询 + 代码评审|
|4|审计|任取一次事件，可按 `trace_id` 还原入口、Agent 序列、工具入参出参、证据、人工动作|现场演示|
|5|治理|Agent/提示词/技能在 `algo_asset` 有登记且 `lifecycle_status='published'`；门禁记录存在|接口查询|
|6|性能|§12.1 指标达标，或样本不足时显式 `insufficient` 并给出补样计划|指标接口 + 报告|
|7|降级|拔掉模型服务后，摘要走模板、诊断走规则，前端出现降级提示，主链路告警不受影响|故障演练|
|8|回退|`ops_ai_rollout` 置 `off` 后 1 分钟内无 Agent 产出，规则基线正常|演练记录|
|9|实训|沙盘库与生产库连接串不同；实训会话不影响生产表；越权尝试被拒并留痕|配置核查 + 攻击用例|
|10|认证衔接|实训成绩仅出现在 `ops_autonomy_cert.evidence_json`，认证仍要求真机观察指标|数据核查|

---

# 十六、附录

## 16.1 术语

|术语|含义|
|---|---|
|计算层|确定性算法与引擎，结果可复现|
|判定层|门禁、准入、认证、灰度|
|叙事层|LLM 负责的语义与表达环节|
|影子（shadow）|只记录不生效，用于对比|
|契约校验|Agent 交接结构的 Schema 与引用一致性校验|
|`insufficient`|样本或证据不足，禁止展示为 0 或默认通过|
|沙盘命名空间|实训专用数据源与身份域|

## 16.2 新增表清单（仅新增，不改既有表）

|表|说明|迁移建议|
|---|---|---|
|`agent_session`|生产会话（`trace_id`、`event_no`、`agent`、`stage`、`model_version`、`prompt_version`、`tokens`、`status`）|`032_agent_runtime.sql`（阶段 1）|
|`agent_step`|会话步骤（工具调用、入参出参摘要、耗时、证据绑定）|同上|
|`agent_prompt`|提示词版本（`prompt_code`、`version`、`content_checksum`、`algo_asset_id`、`status`）|同上|
|`agent_train_course`|课程|`033_agent_training.sql`（阶段 3）|
|`agent_train_scenario`|沙盘情景|同上|
|`agent_train_session`|实训会话|同上|
|`agent_train_step`|实训步骤|同上|
|`agent_train_score`|评分卡|同上|
|`agent_train_question`|题库|同上|

**权限种子（非建表）：** `016_seed_agent_permission.sql`（治理域，阶段 0）写入 `agent:*` 权限点与角色关系，`INSERT IGNORE` 可重入。

**字段增量（不新建表）：** `ops_event` 增加 `summary VARCHAR(512) NULL`（告警/事件摘要，随 `032_agent_runtime.sql` 以守卫 `ALTER` 提交），其余一律复用既有字段或扩词表。所有 DDL 使用 `IF NOT EXISTS`，种子使用 `INSERT IGNORE`，可安全重试。

## 16.3 API 契约摘要（新增，前缀 `/api/agent/v1`）

```
GET    /sessions/:traceId               会话与步骤回放
POST   /invoke                          同步触发（交互式）
POST   /events                          事件驱动入口（幂等键 event_no + stage）
GET    /agents                          角色与接入状态
GET    /metrics                         运行指标（带 sampleCount / insufficient）
GET    /train/...                       见 §5.9
```

统一响应：`{success, data, errorCode, errorMessage, traceId}`；错误码前缀 `AGT-`（如 `AGT-4030` 缺权限、`AGT-4090` 状态非法、`AGT-4220` 契约校验失败）。

## 16.4 指标码表

|指标码|单位|来源|
|---|---|---|
|`accuracy` / `recall` / `false_positive_rate`|0–1|`ops_model_eval`|
|`p95_latency_ms`|毫秒|上报|
|`rca_top3_hit_rate` / `impact_recall` / `part_failure_accuracy` / `evidence_complete_rate`|0–1|`evaluation.js`|
|`agent_fail_rate` / `contract_invalid_rate`|0–1|自监控|
|`train_pass_rate` / `train_hint_avg_level`|0–1 / 次|实训|

## 16.5 引用关系

|本方案内容|引用来源|
|---|---|
|风险分级与执行模式|算法治理卷 §5.6 与 `algo_asset` 表定义|
|门禁与发布|算法治理卷 §5.2–§5.4、`algo_gate_rule`/`algo_release`|
|许可证与 SBOM|技术治理卷 §6.4、`tech_asset`/`tech_artifact`/`tech_license_rule`|
|权限与角色|治理模块 `dg_sys_role_perm`、`server/ops/middleware/auth.js`、`src/access.ts`|
|告警与感知|I1 交付记录、`ops_alert`/`ops_anomaly`/`ops_ai_rollout`|
|诊断与预测|I2 交付记录、`ops_rca_result`/`ops_impact_run`/`evaluation.js`|
|决策与执行|I3 `ops_decision`/`ops_execution`/`ops_autonomy_cert`|
|案例与复盘|I4 `ops_case`/`ops_a4_exception`/`ops_review_report`|
|实训隔离约定|测试库名后缀约定（测试库以 `_test` 结尾，实训库以 `_train` 结尾）|

## 16.6 变更记录

|版本|日期|变更|
|---|---|---|
|V1.0|2026-12|初稿：五层架构、六类 Agent、四网关、三阶段实施|
|V1.1|2026-12|口径统一（风险等级/执行模式/指标码）、Agent 职责重定位为叙事层、落点表与契约、组件现有优先、新增实训模块（§5）、指标与验收可判定化、风险补至 12 条|

> 说明：本版所有表名、字段、枚举与指标码均取自平台现有实现；凡与 V1.0 冲突处，以本版为准。方案不承诺任何未实测的准确率数值，指标一律以“目标 + 实测 + 样本量”三要素呈现。
