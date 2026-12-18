# AI 数字孪生数据中心算法治理模块设计与实施方案

## 文档信息

| 项目 | 内容 |
| ---- | ---- |
| 文档名称 | AI 数字孪生数据中心算法治理模块设计与实施方案 |
| 文档版本 | V1.3（修订版，替代 V1.2） |
| 修订日期 | 2026-12-09 |
| 适用范围 | 湖仓一体数据中心、数据中心数字孪生、AIOps 智慧运维平台 |
| 配套体系 | 运维数据治理、运维算法治理、运维技术治理三位一体 |
| 实际对接底座 | 3d-datacenter 平台（React 19 + Ant Design Pro 5 + Node/Express + MySQL 8）、iTop 工单、可选 VictoriaMetrics |
| 文档定位 | 在现有平台交付形态内可落地的算法治理**实施级**方案：含数据模型、算法包契约、门禁规则、接口清单、前端页面、分阶段验收与文件级变更清单 |
| 修订原则 | 保留 V1.2 的业务目标与算法分类；删除无法交付的开源组件编排；把能力落到平台内可实现的表、接口、门禁与页面；消除与智慧运维 I0–I4 的重复建设 |

> 术语与口径：本文所有界面用语采用中文（如“预执行”“健康度”），技术标识仅在运维提示中保留；时间统一 `Asia/Shanghai`，格式 `YYYY-MM-DD HH:mm:ss`。

---

## 0 修订说明与可行性评估

### 0.1 修订依据

V1.2 的方案思路成立，但其技术底座与本平台真实交付形态存在系统性偏差，若按原文实施，会在阶段 0 即无法推进。本次修订依据三条事实来源：

1. 平台真实运行形态：单容器 Node 运行时 + MySQL 8 + 离线镜像交付（见 [Dockerfile](file:///d:/AIOPS_3D/3d-datacenter/Dockerfile#L47-L77)、[docker-compose.yml](file:///d:/AIOPS_3D/3d-datacenter/docker-compose.yml#L12-L141)）；
2. 平台既有能力：智慧运维 I0–I4 已落地模型注册、评估、漂移、再训练、灰度与自治认证（见 [010_i0_data_preparation.sql](file:///d:/AIOPS_3D/3d-datacenter/server/ops/sql/010_i0_data_preparation.sql)、[014_i4_adaptive.sql](file:///d:/AIOPS_3D/3d-datacenter/server/ops/sql/014_i4_adaptive.sql)）；
3. 算法治理现状：仅有一个静态总览页（[AlgorithmOverview.tsx](file:///d:/AIOPS_3D/3d-datacenter/src/pages/Admin/Algorithm/AlgorithmOverview.tsx)），路由与菜单骨架已就位（[routes.ts](file:///d:/AIOPS_3D/3d-datacenter/config/routes.ts#L704-L721)），无后端。

### 0.2 交付形态事实核对

| 事实项 | V1.2 假设 | 平台实际 | 影响 |
| --- | --- | --- | --- |
| 运行时 | 可自由部署 Python 服务 | 仅 node:20-alpine；运行依赖 express / mysql2 / snmp-native / modbus-serial | MLflow、Feast、Evidently、SHAP、BentoML、Locust 无法内置 |
| 编排 | Airflow 已落地 | 无 Airflow；平台自带 `ops/engines/scheduler.js` + 租约锁单实例选主 | 调度改用平台调度器 |
| 元数据/血缘 | OpenMetadata + OpenLineage | 无该组件；已有 `dg_lineage` + `lineage.js` | 血缘单写 `dg_lineage`，禁止双写同步 |
| 监控大盘 | Prometheus + Grafana | 无；可选 VictoriaMetrics（仅指标存储） | 治理看板由平台页面实现 |
| 审计日志 | OpenSearch | 无；已有 `ops_oper_log` / `dg_operation_log` | 审计写既有表 |
| 容器隔离开发环境 | Docker per 算法 | 平台自身在容器内且离线，无 DinD/K8s | 改为“环境基线登记 + 算法包规范” |
| 数据库 | 未约束 | MySQL 8 单实例，含 `itop` / `itop_dg` / `itop_ops` | 复用 `itop_ops`，不新建 schema |

### 0.3 三维可行性结论

| 维度 | 结论 | 依据 | 处置 |
| --- | --- | --- | --- |
| 技术可行性 | 治理层**高**；开发/测试层按 Python 工具链落地**低** | 组件不可内置；治理层机制（幂等迁移、审计、鉴权、调度、逻辑删除）齐备 | 治理层直接建；开发/测试层转为“算法包契约 + 可执行门禁” |
| 功能可行性 | 资产、生命周期、门禁、发布、评估、漂移、风险、审计**可行**；实验管理、数据版本工具、性能压测平台**需降级** | I0–I4 已覆盖注册/评估/漂移/再训练/灰度，重复建设会形成第二权威源 | 复用为主、增强为辅、新增仅限治理域 |
| 数据一致性 | 若两套模型台账并存则**不可行**；单一权威源下**可行** | `ops_model(model_code, version)` 已有唯一键与评估外键 | 确立 `ops_model` 为唯一模型版本权威表，`algo_*` 为治理扩展 |

### 0.4 关键冲突与处置决策

| 编号 | V1.2 主张 | 冲突点 | 本版决策 |
| --- | --- | --- | --- |
| D1 | MLflow 作为模型注册与版本底座 | 需 Python 与 artifact store；且与 `ops_model` 形成双注册中心 | 不引入 MLflow；`ops_model` 为唯一模型台账，`algo_asset` 做 1:1 治理扩展 |
| D2 | Feast 统一特征口径 | 需 Redis/在线存储，违反“不引入 Redis”约束；`ops_feature` 已具备版本化口径 | 复用 `ops_feature(feature_code, version)`，禁止另建特征库 |
| D3 | DVC 管理数据集版本 | 需额外对象存储与 Python 客户端；`ops_scene_dataset` 已有 version + checksum + frozen | 复用 `ops_scene_dataset`，以 checksum 冻结替代 DVC |
| D4 | Evidently + Alibi Detect 做漂移 | 无 Python；`drift.py` 等价逻辑已用 JS 实现且口径已固化 | 复用 [drift.js](file:///d:/AIOPS_3D/3d-datacenter/server/ops/engines/drift.js)，口径不得分叉 |
| D5 | BentoML 做推理网关与影子流量 | 单进程无法做流量镜像；额外服务不可交付 | 平台只登记发布与影子对比结果，分流由调用方（孪生/告警链路）执行 |
| D6 | Airflow 编排评估与回归 | 无 Airflow | 复用平台调度器，新增任务类型 `algo_gate` / `algo_drift` |
| D7 | OpenMetadata/OpenLineage 双向同步 | 无组件；双写必然不一致 | 血缘只写 `dg_lineage`，新增节点类型需同步引擎与自检脚本 |
| D8 | SHAP 异步归因 | 无 Python 运行时 | 改为“归因结果契约”：高风险算法必须提交可解释输出，平台校验完整性与留存 |
| D9 | 容器化隔离开发环境 | 无 DinD/K8s，离线环境无法拉取基础镜像 | 改为“环境基线登记”（镜像/依赖/SBOM 摘要随算法包登记） |
| D10 | 准入判定“达到预设基线” | 不可执行、不可审计 | 落为 `algo_gate_rule` 规则表 + `POST /gate-runs` 判定接口，返回 pass/blocked/insufficient |

### 0.5 七条硬性原则（本模块必须遵守）

1. **单一权威源**：模型/版本以 `ops_model` 为准；评估以 `ops_model_eval` 为准；漂移以 `ops_model_drift` 为准；算法治理新增表不得保存上述数据的副本。
2. **不重复建设**：能复用 `/api/ops/v1` 已实现能力的，算法治理只做聚合视图与跳转，不新增同义接口。
3. **样本不足即 `insufficient`**：任何评估、漂移、门禁、仿真结论在样本不足时返回 `insufficient`，禁止用默认值、演示数据或测试数据冒充达标。
4. **门禁可执行**：所有准入条件必须是“字段 + 比较符 + 阈值 + 是否必需”，由接口计算并留痕，不做人工口头判定。
5. **默认安全**：高风险算法默认 `simulate`/`assist`，自动执行需单独认证（复用 `ops_autonomy_cert`），并保留人工复核开关。
6. **全链路留痕**：登记、定级、门禁、审批、发布、回滚、下线全部写审计（复用 `ops_oper_log`），写操作与业务同事务。
7. **离线可交付**：不引入新中间件、不新增基础镜像、不产生公网请求；依赖增量仅限纯 JS 包。

---

## 1 定位、范围与边界

### 1.1 模块定位

算法治理为**与数据治理、技术治理并列的治理域**，在平台内落地为：

| 维度 | 取值 |
| --- | --- |
| 前端一级菜单 | 「算法治理」，路由前缀 `/algorithm`，与「数据治理」「智慧运维」「电源管理」同级 |
| 接口域 | `/api/algo/v1`，与 `/api/governance/v1`、`/api/ops/v1`、`/api/power/v1` 同级，纳入 `/api/_routes` 自描述 |
| 数据库 | 复用 `itop_ops` schema，新增 `algo_*` 表（与 `ops_*` 同库以保证外键与事务一致） |
| 权限域 | 新增 `algo:read` / `algo:write` / `algo:execute` / `algo:export`，复用 `dg_sys_permission` 体系 |
| 运行形态 | 随 3d-datacenter 主容器启动，`ALGO_ENABLED=false` 时不挂载路由，不影响既有服务 |

### 1.2 建设目标（量化）

延续 V1.2 的业务目标，但把“建设算法开发平台”收敛为“建设算法治理与准入能力”，对应可验收目标：

| 编号 | 目标 | 验收口径 |
| --- | --- | --- |
| G1 | 统一算法资产台账，打通算法—数据—指标—设备血缘 | 存量算法 100% 登记；每个算法可反查数据集、特征、关联资产、责任人 |
| G2 | 提供可复现的算法包与环境基线登记 | 每个上线版本携带 `commit_sha + package_checksum + requirements/SBOM 摘要`，可重放 |
| G3 | 覆盖需求→开发→门禁→准入→发布→评估→迭代→下线全流程 | 状态机流转 100% 留痕；非法流转被拒绝并记录 |
| G4 | 效果衰减与漂移可感知 | 漂移巡检按场景周期执行；`insufficient` 明示，不伪造结论 |
| G5 | 风险分级与执行模式强绑定 | 一级风险算法默认不可自动执行；越权下发被拦截并告警 |
| G6 | 不重复建设底座、离线可交付 | 无新增中间件；离线包体积增量受控；部署无公网请求 |
| G7 | 支撑等保与运维审计 | 审批、发布、回滚、下线全部可按人/时间/对象追溯 |

> 说明：G4/G5 的业务效果类指标（告警降噪率、MTTR 降幅等）依赖真实生产数据积累，**不得以测试数据验收**；本模块验收只针对“能力可用、口径正确、留痕完整”。

### 1.3 覆盖范围

治理对象为服务于数字孪生与 AIOps 的算法、模型与策略规则，与智慧运维场景定义对齐（`ops_scene` S-01～S-10）：

| 算法类别 | 典型场景（对应场景编号） | 形态 |
| --- | --- | --- |
| 时序预测 | 容量穿越预测 S-05、能耗/PUE 趋势、机柜热点 | 统计/ML |
| 异常检测 | 指标异常 S-02、告警聚合降噪 S-01 | 统计/ML/规则 |
| 根因定位 | 故障根因 S-03、供电路径根因 | 图/规则+概率 |
| 健康评估与预测性维护 | 部件故障预测 S-06、电池健康度、设备健康分 | ML |
| 优化与调度 | 容量规划、能耗优化策略、算力配额建议 | 优化/强化学习 |
| 规则类策略 | 告警抑制与收敛、安全基线判定、变更复核 | 规则 |

### 1.4 与其它模块的能力边界

| 能力 | 归属 | 算法治理的职责 |
| --- | --- | --- |
| 原始监控采集、指标存储 | 智慧运维 | 只读引用指标编码，不采集 |
| 特征定义与版本 | 智慧运维 `ops_feature` | 引用并校验可解析，不新建特征库 |
| 评估集与样本 | 智慧运维 `ops_scene_dataset` / `ops_scene_eval_sample` | 新增“训练/验证/测试划分”与泄漏校验 |
| 模型注册、单次评估 | 智慧运维 `ops_model` / `ops_model_eval` | 扩展治理属性（风险、执行模式、包、责任人） |
| 漂移与再训练 | 智慧运维 `ops_model_drift` / `ops_retrain_request` | 只读展示与门禁引用，不重复实现 |
| 灰度放量 | 智慧运维 `ops_gray_rule` | 发布记录引用灰度规则，不另设放量开关 |
| 数据资产、元数据、血缘 | 数据治理 `dg_asset` / `dg_lineage` | 新增模型/特征/数据集/发布节点类型 |
| 工单与变更审批 | iTop | 高风险审批关联变更单号，回写可选 |
| 3D 可视化与状态联动 | 数字孪生 | 提供算法能力目录与结论摘要接口，不直接渲染 |

### 1.5 本模块不负责

1. 原始监控数据质量校验（数据治理）；
2. 训练算力调度、GPU 资源池（技术治理）；
3. 数字孪生渲染与仿真引擎本体；
4. 算法代码托管与 CI（仅登记 Git 仓库地址与提交号）；
5. 生产推理服务的进程托管（仅登记与校验运行时契约）。

### 1.6 与 V1.2 的范围差异

| V1.2 内容 | 本版处置 |
| --- | --- |
| “算法开发模块”（实验环境、Feast、DVC、MLflow 实验追踪） | 收敛为“算法包规范 + 环境基线登记 + 数据集冻结”，见第 4 章 |
| “算法测试模块”（Pytest、Locust、Airflow 回归） | 收敛为“可执行门禁 + 回归集回放”，见 5.3 与 6 章 |
| 开源选型表（12 组件） | 改为“能力等价实现对照”，见 2.5 |
| 算法分类解析（第 4 章） | 保留并补充“场景映射、风险上限、门禁必选项”，见第 6 章 |

---

## 2 总体架构

### 2.1 分层架构（落到实际承载）

| 层 | 实际承载 | 说明 |
| --- | --- | --- |
| 数据层 | `itop_ops`：指标、设备、告警、评估集；`itop_dg`：资产、元数据、血缘 | 不新建库；跨域只读走服务层 |
| 算法包与契约层 | `algo_package` + manifest + 运行时 HTTP 契约 | 替代 MLflow/BentoML 的“登记 + 校验”职责 |
| 治理核心层 | `algo_asset`、`algo_gate_rule`、`algo_gate_run`、`algo_approval`、`algo_release`、`algo_shadow_compare`、`algo_explain`、`algo_dataset_split` | 本模块新增主体 |
| 执行与评估层 | 复用 `ops/engines`（scheduler、drift、evaluation）+ 算法运行时适配器 | 不引入 Airflow |
| 应用层 | 数字孪生仿真、告警降噪、预测性维护、能耗与容量、工单 | 通过 `/api/algo/v1/catalog` 获取能力目录 |
| 支撑层 | Express 路由、审计中间件、鉴权中间件、平台调度器 | 全部现成 |

### 2.2 端到端链路

```
需求申报(登记 algo_asset)
  → 算法包构建(manifest + commit + checksum 登记 algo_package)
  → 数据集冻结(ops_scene_dataset.frozen + checksum) + 划分落库(algo_dataset_split)
  → 门禁执行(POST /gate-runs：单元/离线效果/鲁棒性/越界/性能/合规/可解释)
  → 准入审批(algo_approval，高风险双人复核 + iTop 变更单)
  → 发布(algo_release：shadow → canary → active，放量读 ops_gray_rule)
  → 影子对比(algo_shadow_compare 由调用方上报)
  → 持续评估(ops_model_eval) + 漂移(ops_model_drift) → 再训练建议(ops_retrain_request)
  → 迭代或下线归档(algo_release=retired，评估与审计记录永久保留)
```

**溯源四元组**（贯穿全链路，缺一不成立）：`model_version` + `dataset_checksum` + `feature_version_set` + `commit_sha`。

### 2.3 与智慧运维 I0–I4 的能力映射

| 算法治理能力 | I0–I4 已有实现 | 本模块动作 |
| --- | --- | --- |
| 资产与版本 | `ops_model` | 1:1 扩展，不新建台账 |
| 单次评估 | `ops_model_eval` + `POST /api/ops/v1/models/:id/evaluations` | 复用；门禁读取其结果 |
| 漂移 | `ops_model_drift` + `POST /api/ops/v1/adaptive/drift/scan` | 复用；不新增漂移算法 |
| 再训练 | `ops_retrain_request` + approve/publish | 复用；门禁通过才允许 publish |
| 灰度 | `ops_gray_rule`（scene + datacenter + ratio） | 引用；不新增放量字段 |
| 自治认证 | `ops_autonomy_cert` | 引用为“自动执行”前置条件 |
| 执行编排 | `ops_execution` / `ops_runbook` | 只读引用，用于风险影响面说明 |

### 2.4 部署与资源约束

| 约束项 | 取值 |
| --- | --- |
| 进程 | 与主应用同容器，`ALGO_ENABLED` 控制挂载 |
| 依赖 | 仅纯 JS（无原生编译）；不新增镜像 |
| 存储 | 归因、影子对比、门禁明细存 MySQL JSON 列；单条明细 ≤ 64KB，超限拒绝 |
| 模型产物 | 不落平台磁盘；仅存 `checksum` 与可访问引用（`package_uri`） |
| 外部调用 | 算法运行时为内网 HTTP；超时 5s、重试 2 次、禁止公网地址（沿用 SSRF 防护） |

### 2.5 开源选型的等价实现对照

| V1.2 组件 | 本项目等价实现 | 能力差异 | 残余风险 |
| --- | --- | --- | --- |
| MLflow 实验追踪 | `ops_model` + `ops_model_eval` + `algo_package` | 无参数/指标自动追踪，靠算法包上报 | 实验对比能力弱，需在包规范里约束必填指标 |
| Feast 特征存储 | `ops_feature(code, version)` | 无在线特征服务 | 在线特征一致性依赖调用方契约 |
| DVC 数据集版本 | `ops_scene_dataset.version + checksum + frozen` | 无大文件存储 | 样本体积受 MySQL 限制，需分页/引用 |
| Evidently / Alibi Detect | `ops/engines/drift.js` | 无自动报告与图 | 漂移类型仅准确率与均值漂移 |
| SHAP / LIME | 归因契约 `algo_explain` | 不内置归因算法 | 需算法侧提供，治理侧只校验与留存 |
| BentoML | 运行时契约（healthz/predict/explain） | 无流量镜像与自动分流 | 影子流量依赖调用方实现 |
| Airflow | 平台调度器（租约锁选主） | 无 DAG 可视化 | 任务编排为固定流水 |
| OpenMetadata / OpenLineage | `dg_lineage`（新增 4 类节点） | 无自动采集 | 需算法侧显式上报血缘 |
| Prometheus / Grafana | 平台治理看板 + 指标表 | 无自由查询 | 看板指标固定 |
| OpenSearch | `ops_oper_log` | 无全文检索 | 审计按字段检索 |
| Locust | 门禁中的性能上报项 | 无压测执行 | 性能数据由算法侧自测上报，需标注测试条件 |

---

## 3 数据模型设计

### 3.1 复用与新增总览

| 类别 | 对象 | 动作 |
| --- | --- | --- |
| 复用 | `ops_model`、`ops_model_eval`、`ops_model_drift`、`ops_retrain_request`、`ops_scene_dataset`、`ops_scene_eval_sample`、`ops_feature`、`ops_scene`、`ops_gray_rule`、`ops_autonomy_cert`、`ops_oper_log`、`dg_asset`、`dg_lineage` | 只读或引用，不修改表结构 |
| 新增 | `algo_asset`、`algo_package`、`algo_gate_rule`、`algo_gate_run`、`algo_approval`、`algo_release`、`algo_shadow_compare`、`algo_explain`、`algo_dataset_split` | 9 张，落在 `itop_ops` |
| 扩展 | `dg_lineage` 节点类型白名单 | 新增 `model`/`feature`/`dataset`/`release` 四类，见 3.6 |

> **不修改 `ops_*` 表结构**。治理属性全部放 `algo_asset` 1:1 扩展表，避免破坏 I0–I4 既有契约与集成测试。

### 3.2 复用对象的关键字段（口径依据）

| 对象 | 关键字段 | 对治理的意义 |
| --- | --- | --- |
| `ops_model` | `model_code, version, status(draft/baseline/validated/gray/published/retired), model_type(rule/statistical/ml/external), feature_codes, dataset_id, owner_name` | 版本唯一键、评估外键、状态机基础 |
| `ops_model_eval` | `eval_no, model_id, dataset_id, accuracy, recall, false_positive_rate, latency_ms, baseline_metrics, sample_count, eval_checksum` | 门禁数据来源；`eval_checksum` 支撑可复现 |
| `ops_model_drift` | `drift_no, baseline/current_accuracy, drift_score, threshold_value, status(ok/watch/drift/insufficient), action` | 漂移判定的唯一口径 |
| `ops_scene_dataset` | `dataset_code, version, checksum, status(draft/ready/frozen/archived), required_positive/negative, confidence, label_definition` | 数据集冻结与泄漏防控基础 |
| `ops_scene_eval_sample` | `dataset_id, sample_key, label, sample_time, asset_id, feature_values` | 划分与回放的最小单元 |
| `ops_feature` | `feature_code, version, calc_normal, window_sec` | 四元组中的特征版本集来源 |
| `ops_gray_rule` | `scene_code, datacenter_code, mode(suggest/confirm/auto), ratio, status` | 放量唯一开关 |

### 3.3 新增表设计

#### 3.3.1 `algo_asset`（算法治理扩展，1:1 对应 `ops_model`）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | BIGINT PK | |
| `model_id` | BIGINT | 唯一，FK → `ops_model(id)` |
| `algo_code` | VARCHAR(64) | 与 `ops_model.model_code` 一致，冗余但加唯一键便于检索 |
| `kind` | VARCHAR(16) | `rule` / `ml` / `external`，与 `model_type` 映射校验 |
| `risk_level` | TINYINT | 1 高 / 2 中 / 3 低，见 5.6 |
| `exec_mode` | VARCHAR(16) | `simulate` / `assist` / `shadow` / `auto` |
| `biz_scene` | VARCHAR(64) | 业务场景中文名（孪生展示用） |
| `asset_scope` | JSON | 关联资产/机房/设备类型（用于影响面） |
| `owner_name` / `owner_dept` | VARCHAR(64) | 责任人与部门 |
| `repo_url` / `commit_sha` | VARCHAR(512) / CHAR(40) | 代码溯源 |
| `env_baseline` | VARCHAR(128) | 环境基线标识（如 `py311-offline-v3`） |
| `tags` | JSON | 信创/协议/风险标签 |
| `lifecycle_status` | VARCHAR(16) | `draft/developing/gated/approved/published/deprecated/retired` |
| `deleted` | TINYINT | 逻辑删除 |

唯一键：`uk_algo_model(model_id, deleted)`、`uk_algo_code(algo_code, deleted)`。

#### 3.3.2 `algo_package`（算法包与环境基线）

| 字段 | 说明 |
| --- | --- |
| `package_no` | 唯一编号，如 `PKG-S05-0007` |
| `model_id` / `model_version` | 绑定的模型与版本 |
| `package_uri` | 包地址（内网对象存储/共享路径），仅登记 |
| `manifest_json` | 规范化 manifest（见附录 B） |
| `runtime_type` | `internal-http` / `external-http` / `builtin` |
| `entrypoint` | 如 `POST /predict` |
| `requirements_checksum` | 依赖清单 SHA-256 |
| `sbom_json` | SBOM 摘要（组件名/版本/许可证） |
| `signature` | 可选签名值 |
| `verify_status` | `unverified/verified/failed`，`failed` 阻断门禁 |

#### 3.3.3 `algo_gate_rule`（门禁规则，可配置）

| 字段 | 说明 |
| --- | --- |
| `rule_code` | 如 `G-ACC-80` |
| `gate_type` | `unit` / `offline` / `robust` / `simulate` / `perf` / `compliance` / `explain` |
| `metric_code` | 对应 `ops_model_eval` 字段或自定义指标（白名单） |
| `operator` | `>=` / `<=` / `==` / `exists` |
| `threshold_value` | DECIMAL，`exists` 时为 NULL |
| `scope_type` / `scope_value` | `global` / `scene` / `algo` / `risk` |
| `required` | 1 必需（不满足即 blocked）/ 0 建议 |
| `version` / `status` | 规则版本化，停用保留历史 |

#### 3.3.4 `algo_gate_run`（门禁执行记录）

| 字段 | 说明 |
| --- | --- |
| `gate_run_no` | 唯一编号 |
| `model_id` / `model_version` | 被判定版本 |
| `dataset_id` / `dataset_checksum` | 数据集与冻结校验和 |
| `feature_version_set` | JSON：`[{code, version}]` |
| `commit_sha` / `package_checksum` | 四元组剩余两项 |
| `result` | `pass` / `blocked` / `insufficient` |
| `checks_json` | 逐项明细：规则、实测值、阈值、结论、证据 |
| `blocked_reasons` | 简明阻断原因（用于通知） |
| `executed_by` / `executed_at` | 执行人与时间 |

> `insufficient` 只在“必需规则的输入缺失”时出现，且**不等同于 pass**，不可提交审批。

#### 3.3.5 `algo_approval`（准入审批）

| 字段 | 说明 |
| --- | --- |
| `approval_no` | 唯一编号 |
| `gate_run_id` | 必须为 `pass` 的门禁记录 |
| `risk_level` | 快照（防止后续被改） |
| `reviewers_json` | 双人复核：`[{user, role, conclusion, at, comment}]` |
| `itop_change_id` | 高风险必填（对齐 iTop 变更单） |
| `conclusion` | `pending` / `approved` / `rejected` / `expired` |
| `expire_at` | 审批有效期（超期需重跑门禁） |

#### 3.3.6 `algo_release`（发布与回滚轨迹）

| 字段 | 说明 |
| --- | --- |
| `release_no` | 唯一编号 |
| `model_id` / `model_version` / `package_no` | 发布对象 |
| `channel` | `shadow` / `canary` / `active` / `rolled_back` / `retired` |
| `gray_rule_id` | 引用 `ops_gray_rule`，**不存 ratio** |
| `approval_id` | 必填（shadow 阶段可为空，canary 起必填） |
| `previous_release_id` | 回滚链 |
| `started_at` / `ended_at` / `operator` / `reason` | 轨迹 |

#### 3.3.7 `algo_shadow_compare`（影子对比）

| 字段 | 说明 |
| --- | --- |
| `release_id` | 影子发布 |
| `window_start` / `window_end` | 对比窗口 |
| `prod_count` / `shadow_count` | 调用次数 |
| `diff_count` / `diff_rate` | 结论差异数与差异率 |
| `decision_impact_json` | 差异是否影响下发动作（关键字段） |
| `status` | `ok` / `watch` / `drift` / `insufficient` |

#### 3.3.8 `algo_explain`（可解释性留存）

| 字段 | 说明 |
| --- | --- |
| `model_id` / `model_version` | 归因对象 |
| `method` | `shap` / `feature_importance` / `rule_trace` / `external` |
| `sample_ref` | 样本引用（`dataset_id + sample_key` 或线上请求 ID） |
| `topk_json` | Top-N 特征贡献：`[{feature, contribution, direction}]` |
| `checksum` | 归因结果校验和 |

#### 3.3.9 `algo_dataset_split`（数据划分与泄漏防控）

| 字段 | 说明 |
| --- | --- |
| `dataset_id` | FK → `ops_scene_dataset(id)` |
| `sample_key` | 与 `ops_scene_eval_sample` 对齐 |
| `split_role` | `train` / `valid` / `test` |
| `assigned_at` / `assigned_by` | 划分留痕 |

唯一键：`uk_split(dataset_id, sample_key)`；机检要求同一 `sample_key` 不得出现在多个 `split_role`。

### 3.4 迁移脚本规范

| 项 | 要求 |
| --- | --- |
| 编号 | 从 `server/ops/sql/019_algo_governance.sql` 起，按 `019/020/...` 递增 |
| 幂等 | 全部 `CREATE TABLE IF NOT EXISTS`；种子用 `INSERT IGNORE`；唯一键包含 `deleted` |
| 版本表 | 复用 `ops_schema_version` 记录已执行脚本 |
| 兼容 | 不改 `ops_*` 既有列；新增列仅在本模块新表内 |
| 权限种子 | `algo:*` 权限点位于 `itop_dg.dg_sys_permission`，脚本必须放 `server/governance/sql/`（治理迁移器执行），放 `server/ops/sql/` 会因缺表导致迁移失败 |
| 变更记录 | 同步更新 [docs/schema-changelog.md](file:///d:/AIOPS_3D/3d-datacenter/docs/schema-changelog.md)，记录新增表、字段、兼容期 |
| 字符集 | `utf8mb4 / utf8mb4_unicode_ci`，与既有表一致 |

### 3.5 索引与容量

| 场景 | 索引 |
| --- | --- |
| 资产列表按风险/状态筛选 | `idx_algo_risk(risk_level, lifecycle_status, deleted)` |
| 门禁按模型查历史 | `idx_gate_model(model_id, executed_at)` |
| 发布按对象查轨迹 | `idx_release_model(model_id, channel)` |
| 影子按窗口统计 | `idx_shadow_release(release_id, window_start)` |
| 履约容量 | 门禁明细 JSON ≤64KB；影子对比按周聚合，保留 180 天；审计沿用 `ops_oper_log` 保留策略 |

### 3.6 血缘节点扩展（强约束）

现有 `dg_lineage` 节点类型白名单为 7 类（`source/metadata/asset/import/clean/quality/ledger`），并在离线自检脚本中**逐类强校验**类型合法性与其映射表存在性。

新增算法相关节点必须**同一次变更内**完成三处修改，否则离线自检会失败：

| 修改点 | 文件 | 内容 |
| --- | --- | --- |
| 节点类型白名单 | [lineage.js](file:///d:/AIOPS_3D/3d-datacenter/server/governance/engines/lineage.js#L8-L19) | 增加 `model` / `feature` / `dataset` / `release` |
| 节点详情解析 | 同上 | 四类节点分别映射到 `ops_model` / `ops_feature` / `ops_scene_dataset` / `algo_release` |
| 自检断言 | [verify-deploy.ps1](file:///d:/AIOPS_3D/3d-datacenter/scripts/verify-deploy.ps1#L459-L466) | 扩展为 11 类逐类映射校验 |

---

## 4 算法包与运行时契约（替代 MLflow / BentoML / DVC）

### 4.1 设计原则

1. **平台管治理，不管训练**：训练在算法侧完成，平台只接收“可验证的声明”；
2. **可复现优先于可托管**：不托管模型文件，托管“四元组 + 依赖校验和”；
3. **契约先行**：任何算法上线前必须可被 `healthz` 探活、可被 `predict` 调用、高风险必须可 `explain`。

### 4.2 manifest 规范（必填项）

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `algo_code` / `version` | 是 | 与 `ops_model` 一致 |
| `kind` | 是 | `rule` / `ml` / `external` |
| `runtime_type` | 是 | `internal-http` / `external-http` / `builtin` |
| `entrypoint` | 是 | 如 `POST /predict` |
| `features` | 是 | `[{code, version}]`，必须存在于 `ops_feature` 且启用 |
| `datasets` | 是 | `[{dataset_code, version, checksum}]`，必须为 `frozen` |
| `risk_level` / `exec_mode` | 是 | 与 `algo_asset` 一致，冲突时以门禁判定为准 |
| `metrics` | 是 | 自报指标：accuracy / recall / mae / p95_latency_ms 等（按 kind 白名单） |
| `requirements` | 是 | 依赖清单（含版本），用于计算 `requirements_checksum` |
| `env_baseline` | 是 | 环境基线标识 |
| `explain` | 高风险必填 | 归因接口或 `rule_trace` 说明 |

> manifest 校验失败即 `algo_package.verify_status=failed`，后续门禁直接 `blocked`。

### 4.3 运行时接口契约

| 接口 | 方法 | 用途 | 约束 |
| --- | --- | --- | --- |
| `/healthz` | GET | 探活与版本自述 | 返回 `{status, algo_code, version}` |
| `/predict` | POST | 推演/预测/判定 | 输入含 `trace_id`、`asset_id`、`features`；输出含 `result`、`confidence`、`evidence` |
| `/explain` | POST | 归因（高风险必需） | 输出 Top-N 特征贡献 |
| `/feedback` | POST | 业务回执（可选） | 用于人工标注闭环，写入 `ops_scene_eval_sample` |

统一要求：超时 5s、失败重试 2 次、返回体必须含 `trace_id`、禁止返回未声明的字段作为决策依据（防止不可解释输出）。

### 4.4 三类接入模式

| 模式 | 适用 | 平台职责 | 影子实现 |
| --- | --- | --- | --- |
| `builtin` | 平台内置引擎（漂移、基线、容量预测） | 直接调用引擎函数 | 无需影子 |
| `internal-http` | 随平台部署的算法服务（同容器/同主机） | 登记地址 + 契约校验 | 调用方双写结果并上报对比 |
| `external-http` | 外部算法平台/厂商服务 | 登记地址 + 白名单 + 契约校验 | 调用方按比例分流并上报对比 |

### 4.5 离线与安全要求

1. 只允许内网地址，禁止 `0.0.0.0/8` 以外公网地址与非标准端口探测（沿用 SSRF 防护）；
2. 算法包登记不落盘模型文件，只存 URI 与校验和；
3. `requirements` 与 SBOM 必须可在离线环境复现，禁止引用公网源；
4. 包签名可选，但 `external-http` 模式必须提供来源与许可证声明。

### 4.6 版本与回滚

- 同一 `model_code` 允许多版本并存，但**同一时刻仅一个 `active`**（唯一约束 + 事务内切换）；
- 回滚即把 `previous_release_id` 指向的版本重新置为 `active`，并写审计与原因；
- 回滚不得复用已 `expired` 的审批，必须重新门禁。

---

## 5 治理核心功能设计

### 5.1 算法资产与元数据

- 登记入口只接受“`ops_model` 已存在”的版本，避免双台账；
- 治理属性（风险、执行模式、责任人、资产范围、标签）在 `algo_asset` 维护；
- 资产详情聚合四类信息：模型与版本（ops）、包与四元组（algo）、评估与漂移（ops）、血缘与关联资产（dg）。

### 5.2 生命周期状态机

| 当前状态 | 允许流转 | 前置条件 |
| --- | --- | --- |
| `draft` | → `developing` | 资产登记完成、责任人明确 |
| `developing` | → `gated` | 包登记且 `verify_status=verified` |
| `gated` | → `approved` | 最新门禁 `pass` 且未过期 |
| `gated` | → `developing` | 门禁 `blocked`（自动回流并通知） |
| `approved` | → `published` | 审批 `approved` 且未过期 |
| `published` | → `deprecated` / `retired` | 出现替代版本 / 下线申请 |
| `deprecated` | → `retired` | 无流量（灰度 ratio=0 且无调用 7 天） |

非法流转一律返回 409 并写审计；状态机实现为纯函数，单元测试覆盖全部边。

### 5.3 可执行门禁

**七类门禁**（对应 V1.2 的测试分类，但全部可机检）：

| 门禁 | 数据来源 | 判定 |
| --- | --- | --- |
| 单元测试 | 算法侧上报（覆盖率、通过率） | 通过率=100%，覆盖率≥阈值 |
| 离线效果 | `ops_model_eval` 最新记录 | accuracy/recall/fpr/MAE 满足 `algo_gate_rule` |
| 鲁棒性 | 算法侧上报（缺失/抖动/扩容场景） | 无严重异常输出，异常样本数≤阈值 |
| 越界仿真 | 仿真回放结果（温度/负载/容量） | 越界次数=0（高风险强制） |
| 性能 | 上报 p95 时延与吞吐 | 满足 SLA 阈值 |
| 合规 | `requirements_checksum` + 许可证清单 | 无禁用许可证，SBOM 完整 |
| 可解释 | `algo_explain` 存在性 | 一级风险必须存在且 Top-N≥3 |

**判定语义**：`pass`（全部必需项满足）/ `blocked`（任一必需项不满足）/ `insufficient`（必需项输入缺失）。门禁结果只由接口产生，不接受人工改写；重跑必须留痕。

### 5.4 发布、影子与灰度

| 阶段 | 动作 | 平台职责 | 调用方职责 |
| --- | --- | --- | --- |
| `shadow` | 影子发布 | 登记 release、提供对比统计接口 | 主备双跑、只记录不执行、上报对比 |
| `canary` | 小流量 | 校验审批、引用 `ops_gray_rule` 的 ratio | 按 ratio 分流并上报差异 |
| `active` | 全量 | 唯一 active 校验、切换审计 | 按 `catalog` 调用 |
| `rolled_back` | 回滚 | 切换版本、写原因、通知 | 停止调用新版本 |

**禁止在本模块重复定义放量比例**，ratio 只读 `ops_gray_rule`；影子差异若影响下发动作（`decision_impact=true`），自动置 `status=drift` 并阻断 `canary` 提升。

### 5.5 评估与漂移

- 评估：沿用 `POST /api/ops/v1/models/:id/evaluations`，本模块只读取并纳入门禁；
- 漂移：沿用 `POST /api/ops/v1/adaptive/drift/scan`，口径固定为“准确率相对下降 + 特征均值 z-score”，样本不足返回 `insufficient`；
- 本模块新增仅两件事：在漂移结论上附加“是否触发门禁复检”的联动标记；漂移 `drift` 时自动创建门禁重跑任务（不自动发布）。

### 5.6 风险分级与执行模式矩阵

| 风险等级 | 典型算法 | 允许的最高执行模式 | 强制要求 |
| --- | --- | --- | --- |
| 一级（高） | 能耗优化下发、自动切换冗余、自动停机/隔离 | `assist`；`auto` 需 `ops_autonomy_cert` + 双人复核 | 必须可解释、必须影子、必须有越界仿真 |
| 二级（中） | 告警降噪、根因推荐、容量/温度预测 | `shadow` / `assist` | 必须离线效果门禁 + 漂移监控 |
| 三级（低） | 只读看板类推演、报表预测 | `auto` | 基础门禁通过即可 |

规则：`exec_mode` 超过风险等级上限时，发布接口直接 409；已发布算法改风险等级需重新审批。

### 5.7 可解释性

- 一级风险算法：每次决策需可追溯的 Top-N 归因（`algo_explain`），留存 180 天；
- 二级风险算法：支持按需归因（抽样留存）；
- 归因缺失时，`/predict` 返回体必须带 `explain_missing=true`，调用方不得据此自动执行。

### 5.8 审计与工单

| 事件 | 记录位置 | 备注 |
| --- | --- | --- |
| 登记/更新/定级/门禁/审批/发布/回滚/下线 | `ops_oper_log`（复用中间件） | 与业务同事务，失败不阻断但告警 |
| 高风险阻断、影子 drift、越权下发 | `ops_oper_log` + iTop 工单 | 工单仅记录关联号，内容在 iTop |

### 5.9 算法能力目录（供孪生与告警调用）

`GET /api/algo/v1/catalog` 输出：`algo_code`、中文名、`kind`、`exec_mode`、当前 `active` 版本、健康状态（评估/漂移结论）、调用契约地址、`risk_level`。

要求：只返回 `published` 且审批有效的算法；批量查询单次 ≤2000 条；结果缓存 15 秒（与 3D 状态查询口径一致）。

---

## 6 典型运维算法的治理要求

> 沿用 V1.2 的算法分类与业务价值，逐类补充“场景映射、指标口径、风险上限、门禁必选项”。

### 6.1 时序预测类

| 项 | 要求 |
| --- | --- |
| 场景 | 容量穿越预测（S-05）、能耗/PUE 趋势、机柜热点 |
| 指标口径 | MAE / RMSE / MAPE；长期推演需分档阈值（≤24h、≤7d、>7d） |
| 风险上限 | 二级（`shadow`/`assist`） |
| 门禁必选 | 离线效果 + 漂移基线 + 数据集冻结校验 |
| 特别约束 | 长周期预测不得用短期指标代替；外推日期需带置信区间，样本不足返回 `insufficient` |

### 6.2 时序异常检测与告警降噪

| 项 | 要求 |
| --- | --- |
| 场景 | 指标异常（S-02）、告警聚合降噪（S-01） |
| 指标口径 | 精确率、召回率、误报率、漏报率；按设备类型分桶统计 |
| 风险上限 | 二级 |
| 门禁必选 | 分桶指标 + 影子对比（人工标注比对） |
| 特别约束 | 必须声明基线更新策略（季节/自动）；波动设备与平稳设备分模型或分阈值 |

### 6.3 故障根因分析

| 项 | 要求 |
| --- | --- |
| 场景 | 故障根因（S-03）、供电路径根因 |
| 指标口径 | Top3 命中率、传播路径匹配度 |
| 风险上限 | 二级 |
| 门禁必选 | 复盘案例集回放 + 证据路径完整性 |
| 特别约束 | 关联不等于因果；不得以该算法单独触发自动隔离 |

### 6.4 设备健康评估与预测性维护

| 项 | 要求 |
| --- | --- |
| 场景 | 部件故障预测（S-06）、电池健康度、设备健康分 |
| 指标口径 | 提前预警时间、故障召回率、提前预警误报率 |
| 风险上限 | 用于自动停机/切换时按一级管理 |
| 门禁必选 | 离线效果 + 归因存在 + 影子验证 |
| 特别约束 | 健康分必须给出构成（容量/循环/役龄等权重），不得输出无解释单值 |

### 6.5 能耗优化与资源调度

| 项 | 要求 |
| --- | --- |
| 场景 | 空调设定值优化、算力负载调度、PUE 优化 |
| 指标口径 | PUE 变化、约束越界次数、策略回退率 |
| 风险上限 | 一级（最高 `assist`，`auto` 需认证） |
| 门禁必选 | 仿真越界 + 安全边界校验 + 双人复核 |
| 特别约束 | 先在孪生仿真验证，再小流量试点；禁止直接全量下发 |

### 6.6 规则类算法

| 项 | 要求 |
| --- | --- |
| 场景 | 告警收敛/抑制、安全基线判定、变更复核 |
| 指标口径 | 覆盖度、误触发率、边界案例通过率 |
| 风险上限 | 按影响面定级 |
| 门禁必选 | 回归用例集回放（防止规则变更引发批量告警异常） |
| 特别约束 | 规则版本与 `ops_alert_rule` 双向引用，禁止同一规则两份配置 |

---

## 7 接口设计

### 7.1 统一规范

| 项 | 规范 |
| --- | --- |
| 前缀 | `/api/algo/v1` |
| 响应 | `{ success, data, traceId }` / `{ success:false, errorCode, errorMessage, traceId, details }` |
| 错误码 | `ALG-4xxx`（参数/状态冲突）、`ALG-4030`（无权限/未审批）、`ALG-4090`（唯一冲突）、`ALG-5031`（依赖不可用） |
| 分页 | `page` / `pageSize`（默认 20，上限 200） |
| 幂等 | 审批、发布、门禁重跑必须带 `Idempotency-Key`，重复请求返回首次结果 |
| 权限 | 读 `algo:read`；写 `algo:write`；执行（门禁/发布/回滚）`algo:execute`；导出 `algo:export` |
| 时间 | `Asia/Shanghai`，`YYYY-MM-DD HH:mm:ss` |
| 校验 | 字段白名单 + 参数化查询；禁止拼接动态字段名 |

### 7.2 权限矩阵

| 角色 | read | write | execute | export |
| --- | --- | --- | --- | --- |
| admin | ✔ | ✔ | ✔ | ✔ |
| engineer | ✔ | ✔ | ✔ | ✔ |
| operator | ✔ | ✖ | ✔（仅门禁重跑） | ✖ |
| viewer | ✔ | ✖ | ✖ | ✖ |

权限种子沿用 `013_seed_power_permission.sql` 的写法：先 `INSERT IGNORE` 权限点，再按角色映射，admin 并行保留 `*`。

### 7.3 接口清单

| 域 | 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- | --- |
| 总览 | GET | `/overview` | read | 治理总览：资产数、风险分布、待审批、漂移告警、门禁通过率 |
| 资产 | GET | `/assets` | read | 列表（风险/状态/场景/关键字） |
| 资产 | POST | `/assets` | write | 为已存在的 `ops_model` 版本创建治理扩展 |
| 资产 | GET | `/assets/:algoCode` | read | 详情聚合（模型、包、门禁、发布、评估、血缘） |
| 资产 | PUT | `/assets/:algoCode` | write | 更新治理属性（风险变更走单独接口） |
| 资产 | POST | `/assets/:algoCode/risk` | execute | 风险定级变更（需理由，写审计） |
| 资产 | GET | `/assets/:algoCode/lifecycle` | read | 生命周期时间线 |
| 包 | POST | `/packages` | write | 登记算法包 + manifest 校验 |
| 包 | GET | `/packages` | read | 包列表 |
| 包 | POST | `/packages/:packageNo/verify` | execute | 依赖/SBOM/契约校验，更新 `verify_status` |
| 门禁规则 | GET/POST/PUT | `/gate-rules`、`/gate-rules/:id` | read / write | 规则维护（版本化） |
| 门禁 | POST | `/gate-runs` | execute | 执行门禁，返回 `pass/blocked/insufficient` |
| 门禁 | GET | `/gate-runs`、`/gate-runs/:id` | read | 历史与明细 |
| 审批 | POST | `/approvals` | write | 提交准入（引用 `gateRun`） |
| 审批 | POST | `/approvals/:id/review` | execute | 复核（双人；高风险需 iTop 变更号） |
| 审批 | GET | `/approvals` | read | 待办/历史 |
| 发布 | POST | `/releases` | execute | shadow/canary/active |
| 发布 | POST | `/releases/:id/promote` | execute | 提升通道（校验审批与门禁有效期） |
| 发布 | POST | `/releases/:id/rollback` | execute | 回滚（必填原因） |
| 发布 | GET | `/releases` | read | 轨迹 |
| 影子 | POST | `/shadow/compare` | write | 调用方上报对比结果 |
| 影子 | GET | `/shadow/compare` | read | 对比统计 |
| 解释 | POST | `/explain` | write | 归因结果登记（校验字段完整性） |
| 解释 | GET | `/explain/:algoCode` | read | 归因查询 |
| 数据集 | GET/POST | `/datasets/:datasetId/splits` | read / write | 训练/验证/测试划分 |
| 数据集 | GET | `/datasets/:datasetId/leak-check` | read | 泄漏校验结果 |
| 目录 | GET | `/catalog` | read | 供孪生/告警调用的能力目录（缓存 15s） |
| 一致性 | GET | `/consistency/check` | read | 一致性机检（供离线自检脚本调用） |

**复用不新增**（前端直接调用 `/api/ops/v1`）：
`GET /models`、`POST /models/:id/evaluations`、`GET /adaptive/drift/reports`、`POST /adaptive/drift/scan`、`GET/POST /adaptive/retrain-requests`、`GET/POST /scenes/datasets`、`POST /scenes/datasets/:id/freeze`、`GET/PUT /adaptive/a4-exceptions`。

### 7.4 门禁判定响应示例

```json
{
  "success": true,
  "data": {
    "gateRunNo": "GR-20261209-0007",
    "modelCode": "MODEL-S-05",
    "modelVersion": "1.2.0",
    "result": "blocked",
    "checks": [
      { "ruleCode": "G-ACC-80", "metric": "accuracy", "actual": 0.762, "operator": ">=", "threshold": 0.8, "conclusion": "fail", "required": true },
      { "ruleCode": "G-P95-500", "metric": "p95_latency_ms", "actual": 420, "operator": "<=", "threshold": 500, "conclusion": "pass", "required": true },
      { "ruleCode": "G-EXP-3", "metric": "explain_topk", "actual": null, "operator": "exists", "threshold": null, "conclusion": "insufficient", "required": true }
    ],
    "blockedReasons": ["accuracy 未达基线 0.80", "缺少可解释归因结果"],
    "evidence": { "datasetChecksum": "9f2c…", "commitSha": "a1b2…", "featureVersionSet": [{"code":"cpu_avg_15m","version":2}] }
  },
  "traceId": "…"
}
```

### 7.5 跨域调用约定

1. 读 `ops_*`、`dg_*` 只允许在服务端通过 `server/ops/db.js` 只读查询或调用 `/api/ops/v1` 内部接口；
2. 禁止跨域写：本模块不允许直接 `INSERT/UPDATE` `ops_model`、`dg_asset`、`dg_lineage` 之外的既有表；
3. 血缘写 `dg_lineage` 必须通过 `lineage.js` 的 `ensureNodeType` 校验；
4. 与 iTop 交互复用服务端凭据，浏览器不得持有 API Key。

---

## 8 前端设计

### 8.1 菜单与路由

```
/algorithm
  ├─ /algorithm/overview        治理总览
  ├─ /algorithm/asset           算法资产台账
  ├─ /algorithm/package         算法包与环境基线
  ├─ /algorithm/gate            准入门禁
  ├─ /algorithm/release         发布与灰度
  ├─ /algorithm/evaluate        评估与漂移（聚合 ops 数据）
  └─ /algorithm/audit           审计与回溯
```

- 路由在 [config/routes.ts](file:///d:/AIOPS_3D/3d-datacenter/config/routes.ts#L704-L721) 的 `/algorithm` 分组下扩展，分组 key 唯一，父路径与子路径前缀严格匹配；
- 页面目录 `src/pages/Algorithm/`，服务层 `src/services/algo/*.ts`；
- 菜单文案写入 `src/locales/zh-CN/menu.ts` 与 `en-US/menu.ts`，采用层级点号 key；
- 按钮权限统一走 `usePermission().hasPerm('algo:write' | 'algo:execute' | 'algo:export')`，写操作按钮在无权限时禁用而非隐藏后报 403。

### 8.2 页面职责

| 页面 | 核心内容 | 关键交互 |
| --- | --- | --- |
| 治理总览 | 风险分布、待审批、门禁通过率、漂移告警、基线对比 | 卡片下钻到对应列表 |
| 算法资产台账 | 列表（场景、风险、执行模式、生命周期）+ 详情抽屉 | 登记、编辑、风险变更（需理由） |
| 算法包与环境基线 | 包列表、manifest 摘要、校验状态、SBOM | 登记包、发起校验、查看失败原因 |
| 准入门禁 | 规则维护 + 门禁执行 + 逐项明细 | 执行判定、查看证据、导出报告 |
| 发布与灰度 | 通道看板（影子/灰度/全量）、审批状态、回滚 | 提升、回滚（必填原因）、影子对比 |
| 评估与漂移 | 评估历史、漂移趋势、再训练建议 | 跳转 `/ops/model`、`/ops/adaptive` |
| 审计与回溯 | 事件时间线、按人/对象/时间检索 | 导出（`algo:export`） |

### 8.3 实现约定

1. 枚举值统一中文映射，未知值原样回退，不阻断展示；
2. 轮询统一使用 30 秒组件，页面隐藏暂停；
3. 空数据必须区分“无记录”与“样本不足”（`insufficient` 显示为“样本不足，暂不判定”，不得显示 0 或“正常”）；
4. 表格列宽总和不得超过容器宽度，超出启用横向滚动，避免表头换行；
5. 只读页面（评估与漂移）不做本地状态副本，切页即刷新，避免与 ops 数据不一致。

### 8.4 与智慧运维页面边界

| 内容 | 归属页面 | 说明 |
| --- | --- | --- |
| 模型注册与单次评估 | `/ops/model` | 算法治理只读聚合，不提供重复入口 |
| 漂移扫描与再训练 | `/ops/adaptive` | 治理页只做趋势与联动入口 |
| 数据集冻结与样本导入 | `/ops/scene` | 算法治理只补充划分与泄漏校验 |
| 算法治理属性与门禁发布 | `/algorithm/*` | 唯一入口 |

---

## 9 数据一致性与质量内建

### 9.1 权威源矩阵

| 对象 | 唯一权威源 | 消费方 | 校验方式 |
| --- | --- | --- | --- |
| 模型与版本 | `ops_model` | 治理台账、发布、孪生目录 | 版本唯一键；禁止“最新版本”隐式引用 |
| 评估结果 | `ops_model_eval` | 门禁、看板 | `eval_checksum` 与数据集 checksum 对齐 |
| 漂移结论 | `ops_model_drift` | 门禁复检、再训练 | 口径比对（同一阈值来源） |
| 数据集 | `ops_scene_dataset` | 门禁、回放 | 必须 `frozen` 且 checksum 匹配 |
| 特征口径 | `ops_feature` | 门禁四元组 | `feature_codes` 全量可解析且启用 |
| 放量比例 | `ops_gray_rule` | 发布 | `algo_release` 不冗余存储 |
| 自动执行资格 | `ops_autonomy_cert` | 发布 | 认证有效期内才允许 `auto` |
| 资产身份 | `dg_asset` | 血缘、影响面 | 编码唯一，不做名称模糊匹配 |
| 血缘 | `dg_lineage` | 血缘图、自检 | 节点类型白名单 + 逐类映射校验 |

### 9.2 四元组强制校验

门禁执行时必须同时具备且一致：

| 项 | 校验规则 |
| --- | --- |
| `model_version` | 必须为 `ops_model` 中存在且未删除的版本，与 manifest 一致 |
| `dataset_checksum` | 必须等于 `ops_scene_dataset.checksum` 且状态 `frozen` |
| `feature_version_set` | 每个 `feature_code` 必须存在且 `status=1`，版本与 manifest 一致 |
| `commit_sha` | 40 位十六进制；与 `algo_package.manifest` 一致 |

任一不满足：`result=insufficient`，并记录 `blocked_reasons`。

### 9.3 样本隔离与泄漏防控

1. 冻结后禁止追加样本（`frozen` 状态下写样本返回 409）；
2. `algo_dataset_split` 保证同一 `sample_key` 只属于一个角色；
3. `leak-check` 返回：跨角色重复数、训练集与测试集时间窗重叠、同一资产同窗口跨集合重复；
4. 训练集不得出现在门禁的评估数据集中（机检，不靠人工约定）。

### 9.4 指标口径统一

| 指标 | 口径 | 单位 |
| --- | --- | --- |
| `accuracy` / `recall` / `false_positive_rate` | 0–1 小数，与 `ops_model_eval` 一致 | 无量纲 |
| `mae` / `rmse` | 与被预测量同单位，必须在 manifest 声明 | 随指标 |
| `p95_latency_ms` | 服务端计时，含网络 | 毫秒 |
| 漂移 `drift_score` | 相对下降比例，正数表示退化 | 无量纲 |
| 影子 `diff_rate` | 差异样本数 / 有效样本数 | 无量纲 |

时间相关：统计窗口一律按 `sample_time`（数据产生时间）而非入库时间；跨时区数据必须先归一。

### 9.5 双权威源防护（实现层约束）

| 风险 | 防护 |
| --- | --- |
| 另建模型台账 | 代码评审红线：`algo_*` 表禁止出现 `model_name`、`dataset_ref` 等可替代 `ops_model` 的字段 |
| 另建漂移算法 | `algo` 模块不得引入第二个漂移实现；仅允许调用 `drift.js` |
| 另设灰度开关 | `algo_release` 不得存 `ratio`；`mode` 只读 `ops_gray_rule` |
| 双写血缘 | 血缘仅写 `dg_lineage`，禁止向外部血缘系统同步 |

### 9.6 一致性机检清单（纳入离线自检）

| 编号 | 检查项 | 失败含义 |
| --- | --- | --- |
| C1 | `algo_asset.model_id` 全部存在于 `ops_model` 且未删除 | 孤儿资产 |
| C2 | `algo_asset.algo_code = ops_model.model_code` | 身份错位 |
| C3 | 每个 `published` 版本存在有效审批与 `pass` 门禁 | 绕过门禁上线 |
| C4 | 同一 `model_code` 的 `active` 发布数量 ≤1 | 双版本同时全量 |
| C5 | `algo_gate_run.dataset_checksum` 与数据集一致 | 评估集被替换 |
| C6 | `algo_dataset_split` 无跨角色重复 `sample_key` | 数据泄漏 |
| C7 | 一级风险算法均有 `algo_explain` 记录 | 高风险不可解释 |
| C8 | `exec_mode=auto` 的算法均有有效 `ops_autonomy_cert` | 越权自动执行 |
| C9 | 血缘节点类型均在白名单内且可映射 | 血缘断裂 |
| C10 | 发布记录引用的 `gray_rule_id` 存在 | 放量失控 |

`GET /api/algo/v1/consistency/check` 一次性返回全部结果；离线自检脚本在任一失败时以非零码退出。

---

## 10 分阶段实施与验收

> 不设时间估算，按“阶段门禁”推进：上一阶段验收不通过不得进入下一阶段。
> 本模块共 6 个阶段（A0–A5），**每个阶段结束时必须满足“可登录验收”**：容器重建后用真实账号登录，能在菜单中看到本阶段新增页面，并完成本阶段声明的关键操作且数据落库持久化。

### 10.0 阶段通则

#### 10.0.1 每阶段五条产线（缺一不算完成）

| 产线 | 交付要求 |
| --- | --- |
| 功能开发 | 接口可用、鉴权生效、审计留痕、幂等与状态冲突有明确错误码 |
| 数据开发 | 迁移脚本（幂等）、种子数据、存量回填、测试数据准备与清理，均可在空库重放 |
| UI 开发 | 页面/路由/菜单/面包屑/权限按钮/空态/错误态/中文枚举，六项一致 |
| 全面测试 | 单元（纯函数）、集成（独立测试库）、接口冒烟、一致性机检、UI 手工验收用例、回归 |
| 交付与门禁 | 变更清单更新、`check:deliver` 通过、离线可用，阶段验收记录归档 |

#### 10.0.2 “可登录验收”的五项硬标准

每阶段结束，在**重建容器后**（`docker compose build 3d-datacenter` + 重启，禁止热改内存态）验证：

| 序号 | 硬标准 | 观察点 |
| --- | --- | --- |
| L1 | 菜单可见 | admin 登录后侧边栏「算法治理」下出现本阶段页面；`/algorithm/*` 直达不 403 |
| L2 | 首屏无错 | 页面无白屏、无 404、无接口 500，浏览器控制台无未捕获异常 |
| L3 | 空态与有数态 | 空库时展示“暂无数据”而非报错；有数据时列表/详情/统计一致 |
| L4 | 关键操作闭环 | 本阶段声明的写操作可完成，刷新后仍存在（落库），非法操作有中文提示 |
| L5 | 权限生效 | viewer 只见只读、写按钮禁用；越权接口返回 403 且写审计 |

#### 10.0.3 每阶段固定收尾五步

1. 迁移连续执行两次 → `ops_schema_version` 无重复记录、无 `failed`；
2. 独立测试库跑 `npm run test:algo` / `npm run test:algo:db` 全绿；
3. 重建容器 → 登录 `http://localhost:8000`（admin / ant.design）执行本阶段登录验收清单；
4. 跑阶段门禁：`npm run schema:check`、`npm run check:deliver`、`powershell -File scripts/verify-deploy.ps1`；
5. 更新第 11 章变更清单与 `docs/schema-changelog.md`，归档阶段验收记录。

#### 10.0.4 环境、账号与数据策略

| 项 | 约定 |
| --- | --- |
| 业务库 | `itop_ops`（`algo_*` 与 `ops_*` 同库） |
| 测试库 | `itop_ops_test`，集成测试强制 `ALGO_TEST_DB=1`，用例前后清理 `algo_*` |
| 账号 | admin / engineer / operator / viewer，密码 `ant.design`（平台内置演示账号） |
| 演示数据 | 统一标记演示来源，默认查询排除，`includeDemo=1` 才包含；**门禁与评估禁止使用** |
| 存量回填 | 从 `ops_model` 回填，`INSERT IGNORE` 可重跑；回填不修改 `ops_*` |
| 回滚 | 每阶段迁移只增不改；功能回退通过 `ALGO_ENABLED=false` 关闭路由挂载 |

### 10.1 阶段总览

| 阶段 | 主题 | 新增页面 | 新增数据脚本 | 可登录验收核心点 |
| --- | --- | --- | --- | --- |
| A0 | 基座、权限与治理总览 | 治理总览（真实数据版） | `019`、`020`、治理库 `014`（权限） | 总览四卡片显示真实计数与空态 |
| A1 | 算法资产与算法包 | 资产台账、算法包 | `021` | 存量算法可见可查、可登记治理属性 |
| A2 | 门禁与准入审批 | 准入门禁（含审批页签） | `022` | 执行门禁得到三态之一并留痕 |
| A3 | 发布、影子与能力目录 | 发布与灰度 | `023`（可选演示） | 影子发布、对比判 drift、回滚 |
| A4 | 评估漂移聚合、可解释与审计 | 评估与漂移、审计与回溯 | `024` | 数值与 `/ops/model` 一致、审计可检索导出 |
| A5 | 血缘扩展、一致性自检与离线收口 | 无新页（总览加一致性卡片、详情加血缘页签） | `025` | 一致性 10/10、血缘可展开、离线演练通过 |

### 10.2 A0：基座、权限与治理总览

**目标**：打通“路由—权限—迁移—审计—总览”最小闭环，为后续阶段提供可登录的空壳。

**功能开发**

| 编号 | 内容 | 说明 |
| --- | --- | --- |
| A0-F1 | `server/algo/index.js` 路由装配 | 挂载 `/api/algo/v1`，复用 ops 鉴权/审计中间件，纳入 `/api/_routes` |
| A0-F2 | `server/algo/config.js` | `ALGO_ENABLED`、`ALGO_GATE_EXPIRE_HOURS`、`ALGO_CATALOG_CACHE_SEC` 等默认值 |
| A0-F3 | `server/algo/db.js` | 复用 ops 连接池，不新建池 |
| A0-F4 | `GET /healthz` | 返回模块状态、迁移版本、DB 连通性 |
| A0-F5 | `GET /overview` | 资产数、风险分布、待审批、门禁通过率、漂移告警（A0 允许全 0） |
| A0-F6 | `GET /consistency/check` | 返回 C1–C10 骨架，未实现项固定返回 `not_ready`（禁止返回通过） |
| A0-F7 | 错误码与响应统一 | `ALG-4xxx` 分段，`mapDatabaseError(prefix='ALG')` |

**数据开发**

| 编号 | 内容 |
| --- | --- |
| A0-D1 | `server/ops/sql/019_algo_governance.sql`：9 张 `algo_*` 表 + 索引 + 外键（`model_id → ops_model`） |
| A0-D2 | `server/ops/sql/020_algo_seed_gate.sql`：七类门禁基线规则（10 条）。**权限种子不在运维库**：`algo:*` 权限点位于 `itop_dg`，脚本为 `server/governance/sql/014_seed_algo_permission.sql`，由治理迁移器执行 |
| A0-D3 | 迁移脚本纳入 `server/ops/sql/` 目录（由既有 `runOpsMigrations` 扫描 `server/ops/sql/*.sql` 顺序执行，版本写入 `ops_schema_version`），**不新建独立迁移器** |
| A0-D4 | 空库与已有库两种场景各重放一次，确认 `CREATE TABLE IF NOT EXISTS` / `INSERT IGNORE` 生效 |

**UI 开发**

| 编号 | 内容 |
| --- | --- |
| A0-U1 | 新增 `src/pages/Algorithm/Overview/index.tsx`，替换现有静态页（原 `src/pages/Admin/Algorithm/AlgorithmOverview.tsx` 保留至 A1 后删除） |
| A0-U2 | 路由 `/algorithm` 下新增 `overview` 子路由，`config/routes.ts` 分组 key 唯一、父子路径前缀一致 |
| A0-U3 | 菜单文案 `menu.algorithm` / `menu.algorithm.overview` 中英文补全，面包屑正确 |
| A0-U4 | 权限 `src/access.ts` 增加 `canAlgo`；按钮按 `hasPerm('algo:*')` 控制 |
| A0-U5 | 空态：四卡片显示“暂无数据”，不显示 0 伪装成正常；接口失败显示重试按钮 |
| A0-U6 | `src/services/algo/client.ts`、`overview.ts` 封装，统一错误提示 |

**全面测试**

| 类型 | 用例 |
| --- | --- |
| 单元 | 配置默认值解析、权限码匹配（`algo:read` / `*` / 无权限）、一致性检查“未实现返回 not_ready” |
| 接口 | `/healthz` 200；`/overview` 字段完整；`/consistency/check` 返回 10 项；`/api/_routes` 含 algo 模块 |
| 迁移 | 连续两次执行，`ops_schema_version` 新增记录数第二次为 0；`failed` 记录为 0 |
| 权限 | viewer 调 `POST /assets` → 403；operator 调 `GET /overview` → 200 |
| UI | L1–L5 五项硬标准 |

**登录验收清单（A0）**

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 1 | `admin / ant.design` 登录 → 侧边栏「算法治理」 | 展开见「治理总览」 |
| 2 | 点击进入 `/algorithm/overview` | 四卡片渲染，显示“暂无数据”，无报错 |
| 3 | 刷新页面 | 数据与首屏一致，无 404 |
| 4 | 退出后以 `viewer / ant.design` 登录 | 可见总览，页面无写操作入口 |
| 5 | 访问 `/algorithm/asset`（未开放） | 显示 404 或“功能即将上线”，不白屏 |

**退出条件**：迁移幂等通过；`/api/_routes` 已登记；权限种子生效；`npm run schema:check` 通过；L1–L5 全绿。

### 10.3 A1：算法资产与算法包

**目标**：把 `ops_model` 存量模型纳入治理台账，算法包可登记可校验。

**功能开发**

| 编号 | 内容 | 关键规则 |
| --- | --- | --- |
| A1-F1 | `GET /assets`（分页、风险/状态/场景/关键字） | 默认排除演示数据 |
| A1-F2 | `POST /assets` | 必须存在 `ops_model`；`algo_code = model_code`；重复 409 |
| A1-F3 | `GET /assets/:algoCode` | 聚合模型、包、门禁、发布、评估、血缘 |
| A1-F4 | `PUT /assets/:algoCode` | 字段白名单；不可改 `model_id` |
| A1-F5 | `POST /assets/:algoCode/risk` | 需理由；写审计；风险变更后需重新审批（A2 生效） |
| A1-F6 | `POST /packages` + `GET /packages` | manifest 解析、`features` 必须存在于 `ops_feature` 且启用 |
| A1-F7 | `POST /packages/:packageNo/verify` | 依赖校验和、SBOM 完整、契约地址可达（5s 超时），失败置 `failed` |
| A1-F8 | `server/algo/engines/manifest.js` | 纯函数校验，返回逐项错误 |
| A1-F9 | `server/algo/engines/state-machine.js` | `draft→developing→gated` 允许，其余 409 |

**数据开发**

| 编号 | 内容 |
| --- | --- |
| A1-D1 | `021_algo_seed_asset_from_ops.sql`：从 `ops_model`（`deleted=0`）回填 `algo_asset`，默认 `risk_level=2`、`exec_mode=assist`，`kind` 由 `model_type` 映射 |
| A1-D2 | 回填校验 SQL：`algo_asset` 条数 = `ops_model` 有效版本数；`algo_code` 与 `model_code` 全等 |
| A1-D3 | 测试数据集：在 `itop_ops_test` 准备 3 个模型版本（正常/缺特征/无评估），供 A2 使用 |

**UI 开发**

| 编号 | 内容 |
| --- | --- |
| A1-U1 | 资产台账：筛选栏 + 表格（场景、风险、执行模式、生命周期、责任人）+ 分页，列宽不超容器，超出横向滚动 |
| A1-U2 | 登记/编辑弹窗：仅可选已存在的 `ops_model` 版本；错误内联展示 |
| A1-U3 | 详情抽屉：基本信息、四元组、关联数据集与特征、生命周期时间线 |
| A1-U4 | 算法包页：列表、manifest 摘要、校验状态标签、失败原因抽屉 |
| A1-U5 | 中文枚举：`ml/rule/external`、`draft/gated/published` 等映射；未知值原样回退 |

**全面测试**

| 类型 | 用例 |
| --- | --- |
| 单元 | manifest 全字段缺失/非法枚举/特征不存在/数据集未冻结；`kind↔model_type` 映射；状态机非法流转 |
| 集成 | 重复登记 409；`model_id` 不存在 404；包校验失败 → `verify_status=failed`；无 `algo:write` 403 |
| 一致性 | C1（孤儿资产=0）、C2（编码一致=0 差异） |
| UI | 登记→列表出现→详情可查→刷新仍在 |

**登录验收清单（A1）**

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 1 | 登录 →「算法治理 > 算法资产台账」 | 列表显示回填的存量模型（S-01～S-10 规则基线） |
| 2 | 按风险=二级筛选 | 结果与列表标记一致 |
| 3 | 打开任一资产详情 | 显示版本、责任人、四元组（缺失项显示“未登记”） |
| 4 | 登记一个不存在的 `model_code` | 中文提示“模型未在智慧运维登记”，不落库 |
| 5 | 重复登记同一版本 | 提示“已存在”，HTTP 409 |
| 6 | 「算法包」页登记包并校验 | 校验失败时展示逐项原因 |

**退出条件**：C1/C2 通过；资产覆盖率 100%；包登记与校验闭环；L1–L5 全绿。

### 10.4 A2：门禁与准入审批

**目标**：把“准入”变成可执行判定与可追溯审批。

**功能开发**

| 编号 | 内容 | 关键规则 |
| --- | --- | --- |
| A2-F1 | `GET/POST/PUT /gate-rules` | 规则版本化；停用保留历史 |
| A2-F2 | `POST /gate-runs` | 校验四元组 → 匹配规则 → 计算 `pass/blocked/insufficient`；写 `checks_json` |
| A2-F3 | `GET /gate-runs`、`/gate-runs/:id` | 明细可导出（CSV，UTF-8 BOM） |
| A2-F4 | `server/algo/engines/gate.js` | 纯函数：规则匹配、比较符、必需项缺失判定 |
| A2-F5 | `POST /approvals` | 仅接受 `pass` 且未过期的门禁；过期拒绝 409 |
| A2-F6 | `POST /approvals/:id/review` | 双人复核；一级风险必须携带 iTop 变更单号 |
| A2-F7 | 生命周期联动 | 门禁 `pass` → `gated`；`blocked` → 回流 `developing` 并通知 |
| A2-F8 | 幂等 | 门禁重跑、审批提交带 `Idempotency-Key`，重复返回首次结果 |

**数据开发**

| 编号 | 内容 |
| --- | --- |
| A2-D1 | `022_algo_seed_gate_rules.sql`：七类门禁基线（准确率≥0.80、召回≥0.75、误报≤0.15、p95≤500ms、覆盖率≥0.60、SBOM 完整、一级风险归因 Top-N≥3） |
| A2-D2 | 测试数据：`itop_ops_test` 造 3 组场景——指标达标（pass）、指标不达标（blocked）、缺评估或数据集未冻结（insufficient） |
| A2-D3 | 数据集冻结前置：复用 `POST /api/ops/v1/scenes/datasets/:id/freeze`，不自建冻结逻辑 |

**UI 开发**

| 编号 | 内容 |
| --- | --- |
| A2-U1 | 准入门禁页：门禁执行面板（选算法版本 + 数据集）、结果卡（三态色标）、逐项明细表 |
| A2-U2 | 阻断原因区：逐条中文说明 + 建议动作（补评估/补数据集/补归因） |
| A2-U3 | 规则维护弹窗：阈值、必需项、适用范围，保存前二次确认 |
| A2-U4 | 审批页签：待办列表、复核弹窗（结论 + 意见 + iTop 单号）、双人复核进度可视化 |
| A2-U5 | `insufficient` 专用文案：“样本不足，暂不判定”，禁止显示为通过 |

**全面测试**

| 类型 | 用例 |
| --- | --- |
| 单元 | 比较符边界（等于阈值）、必需项缺失、空规则集、规则版本冲突 |
| 集成 | 三态各一例；门禁过期后审批 409；同一用户重复复核 409；双人复核后 `approved` |
| 一致性 | C3（published 必须有有效审批与 pass 门禁）、C5（数据集 checksum 一致） |
| UI | 执行→阻断原因可读→补数据后重跑→通过→提交审批→双人复核 |

**登录验收清单（A2）**

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 1 | 进入「准入门禁」，选择 `MODEL-S-05` 执行 | 显示 `样本不足`（无评估），逐项原因可读 |
| 2 | 在测试库补齐评估与冻结数据集后重跑 | 显示 `通过` 或 `已阻断`，明细含实测值与阈值 |
| 3 | 点击“提交审批” | 生成待办；门禁过期时提示“门禁结果已过期” |
| 4 | 用同一账号复核 | 提示“需另一名复核人”，不允许自审自批 |
| 5 | 换 engineer 账号复核 | 状态变 `已通过`，附录显示两名复核人 |
| 6 | 用 viewer 访问门禁执行 | 按钮禁用，接口 403 |

**退出条件**：三态可复现（脚本化）；C3/C5 通过；审批不可自审；L1–L5 全绿。

### 10.5 A3：发布、影子与能力目录

**目标**：版本可发布、可对比、可回滚，孪生与告警可获取算法目录。

**功能开发**

| 编号 | 内容 | 关键规则 |
| --- | --- | --- |
| A3-F1 | `POST /releases` | `shadow` 可无审批；`canary`/`active` 必须有 `approved` 且未过期 |
| A3-F2 | `POST /releases/:id/promote` | 影子差异 `drift` 或 `decision_impact=true` 时禁止提升 |
| A3-F3 | `POST /releases/:id/rollback` | 必填原因；回滚不复用旧审批 |
| A3-F4 | 唯一 active 约束 | 同 `model_code` 同时仅一条 `active`，事务内切换 |
| A3-F5 | `POST/GET /shadow/compare` | 校验窗口合法、计数自洽（`diff_count ≤ min(prod, shadow)`） |
| A3-F6 | `GET /catalog` | 仅 `published` 且审批有效；15 秒缓存；单次 ≤2000 条 |
| A3-F7 | `POST /explain`、`GET /explain/:algoCode` | 校验 Top-N 结构与 `checksum`；一级风险缺归因禁止 `active` |

**数据开发**

| 编号 | 内容 |
| --- | --- |
| A3-D1 | 复用 A0 已建 `algo_release` / `algo_shadow_compare` / `algo_explain`，不新增表 |
| A3-D2 | 索引校验：`idx_release_model`、`idx_shadow_release` 生效（`EXPLAIN` 验证） |
| A3-D3 | `023_algo_seed_demo_scene.sql`（可选）：演示用发布与影子对比数据，全部标记演示来源，默认排除 |

**UI 开发**

| 编号 | 内容 |
| --- | --- |
| A3-U1 | 发布与灰度页：通道看板（影子/灰度/全量列）+ 版本卡 + 审批状态 |
| A3-U2 | 提升/回滚弹窗：前置条件校验结果前置展示（审批、门禁、影子差异） |
| A3-U3 | 影子对比区：差异率趋势、`decision_impact` 标记、`insufficient` 文案 |
| A3-U4 | 资产详情新增“可解释”页签：Top-N 特征贡献表格 |
| A3-U5 | 能力目录只读预览（供联调）：列表 + 复制调用地址，禁止在页面改数据 |

**全面测试**

| 类型 | 用例 |
| --- | --- |
| 单元 | 通道流转合法性、唯一 active 判定、阴影窗口校验、catalog 过滤与缓存键 |
| 集成 | 无审批提升 409；drift 时提升 409；回滚后 active 唯一；catalog 不含 draft；归因缺字段 400 |
| 一致性 | C4（active ≤1）、C7（一级风险有归因）、C8（auto 需认证）、C10（gray_rule 存在） |
| UI | 影子发布→上报对比→禁止提升→回滚→目录消失 |

**登录验收清单（A3）**

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 1 | 对已审批算法发起「影子」发布 | 看板出现影子版本，状态“影子运行中” |
| 2 | 上报一次 `decision_impact=true` 的对比 | 状态变“漂移”，提升按钮禁用并显示原因 |
| 3 | 重复上报 `ok` 对比并刷新 | 差异率更新，趋势图刷新 |
| 4 | 执行回滚 | 需填原因；成功后 active 回到上一版本 |
| 5 | 访问能力目录预览 | 只出现 `published` 且审批有效的算法 |
| 6 | 一级风险算法未提交归因 | 无法提升为“全量”，提示补归因 |

**退出条件**：C4/C7/C8/C10 通过；提升与回滚可复现；目录接口有缓存命中；L1–L5 全绿。

### 10.6 A4：评估漂移聚合、可解释与审计回溯

**目标**：治理视角可看效果与漂移，全流程可追溯、可导出。

**功能开发**

| 编号 | 内容 | 关键规则 |
| --- | --- | --- |
| A4-F1 | `GET /evaluate/summary`、`/evaluate/history` | 只读聚合 `ops_model_eval`、`ops_model_drift`、`ops_retrain_request`，不落副本表 |
| A4-F2 | `GET /audit/events` | 读 `ops_oper_log`（按对象/人/时间/结果），字段白名单 |
| A4-F3 | `GET /audit/export` | 流式 CSV，UTF-8 BOM，转义逗号/引号/换行；需 `algo:export` |
| A4-F4 | 漂移联动 | `drift` 结论时标记“需重跑门禁”，并可一键跳转门禁（不自动发布） |
| A4-F5 | 口径防护 | 聚合接口返回 `sourceTable` 与 `computedAt`，便于核对 |

**数据开发**

| 编号 | 内容 |
| --- | --- |
| A4-D1 | `024_algo_query_index.sql`：仅新增只读视图/索引（如 `v_algo_eval_latest`），不改 `ops_*` 表结构 |
| A4-D2 | 视图列名采用完整 snake_case，禁止缩写，避免 UNION 列错位 |
| A4-D3 | 大数据量校验：按 30 天窗口压测 `ops_model_eval`/`ops_oper_log` 查询，确认 <300ms |

**UI 开发**

| 编号 | 内容 |
| --- | --- |
| A4-U1 | 评估与漂移页：评估历史表、漂移趋势、再训练状态；每行提供跳转 `/ops/model`、`/ops/adaptive` |
| A4-U2 | 审计与回溯页：时间线 + 多条件检索 + 分页 + 导出按钮（按权限显示） |
| A4-U3 | 空数据处理：无评估显示“暂无评估记录”，漂移不足显示“样本不足” |
| A4-U4 | 数值与 `/ops` 页面保持同源展示，不缓存本地副本，切页即刷新 |

**全面测试**

| 类型 | 用例 |
| --- | --- |
| 单元 | 聚合计算边界（无评估/单版本/多版本）、CSV 转义、时间格式 |
| 集成 | 同一模型在 `/algo/evaluate/summary` 与 `/ops/models` 指标数值一致；导出 200 且含 BOM |
| 一致性 | 聚合结果与源表逐条比对（0 差异） |
| UI | 导出文件 Excel 正常打开、中文不乱码；检索条件组合生效 |

**登录验收清单（A4）**

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 1 | 进入「评估与漂移」 | 列表含 A2/A3 产生的评估，数值与 `/ops/model` 一致 |
| 2 | 点击“查看漂移” | 跳转 `/ops/adaptive` 对应记录 |
| 3 | 进入「审计与回溯」 | 能查到 A0–A3 的门禁、审批、发布记录 |
| 4 | 按“操作人=admin、时间=今日”检索 | 结果与操作次数吻合 |
| 5 | 导出 CSV 并用 Excel 打开 | 中文正常、字段不串列 |
| 6 | viewer 访问导出 | 按钮不可见或禁用，接口 403 |

**退出条件**：口径一致性机检 0 差异；导出可用；L1–L5 全绿。

### 10.7 A5：血缘扩展、一致性自检与离线收口

**目标**：算法纳入统一血缘，一致性可机检，离线交付完整。

**功能开发**

| 编号 | 内容 | 关键规则 |
| --- | --- | --- |
| A5-F1 | 血缘上报 | 新增 `model`/`feature`/`dataset`/`release` 四类节点，写 `dg_lineage`，经 `ensureNodeType` 校验 |
| A5-F2 | `GET /assets/:algoCode/lineage` | 返回上下游（模型→特征/数据集/发布→资产） |
| A5-F3 | `GET /consistency/check` 补齐 C1–C10 | 每项返回 `pass/fail/not_ready` + 证据 SQL 结果 |
| A5-F4 | 高风险阻断工单 | 越权下发或 C3/C8 失败时调用 iTop 建单，回写关联号 |
| A5-F5 | 定时任务 | 新增 `algo_gate_expire`（审批过期）与 `algo_consistency`（每日一致性巡检），复用调度器与租约锁 |

**数据开发**

| 编号 | 内容 |
| --- | --- |
| A5-D1 | `025_algo_lineage_backfill.sql`：为存量算法补 `model→feature`、`model→dataset`、`model→release` 边，幂等 |
| A5-D2 | 血缘断言 SQL：四类节点全部可映射到对应表，孤儿边为 0 |
| A5-D3 | 同步更新 `scripts/verify-deploy.ps1`：血缘节点类型由 7 类扩为 11 类逐类映射校验，并新增 C1–C10 |

**UI 开发**

| 编号 | 内容 |
| --- | --- |
| A5-U1 | 资产详情新增“血缘”页签：上下游列表 + 可展开层级（无图引擎依赖） |
| A5-U2 | 治理总览新增“一致性”卡片：显示 `通过数/10`，点击展开逐项结果与失败证据 |
| A5-U3 | 失败项高亮并给出修复建议，禁止只显示红叉 |

**全面测试**

| 类型 | 用例 |
| --- | --- |
| 单元 | 节点类型白名单、非法类型报错、一致性项聚合 |
| 集成 | 全链路：登记→门禁→审批→影子→提升→漂移→重训练→下线，每步留痕可查 |
| 一致性 | C1–C10 全通过；故意构造孤儿资产/双 active/跨划分样本，确认能检出 |
| 离线 | 离线包部署后无公网环境下跑完整演练脚本 |
| 回归 | 既有 `/ops/*`、`/power/*`、`/governance/*` 页面与接口不受影响 |

**登录验收清单（A5）**

| 步骤 | 操作 | 预期 |
| --- | --- | --- |
| 1 | 登录 → 治理总览 | 一致性卡片显示 `10/10 通过` |
| 2 | 点击展开 | 逐项显示检查项、结果、证据摘要 |
| 3 | 打开资产详情 →“血缘”页签 | 显示特征、数据集、发布三类上下游 |
| 4 | 人为把某资产标记删除后刷新一致性 | 对应项显示失败与修复建议 |
| 5 | 以 engineer 完成一次全流程演练 | 登记→门禁→审批→影子→回滚全部成功 |
| 6 | 关闭 `ALGO_ENABLED=false` 重启 | 菜单入口提示未启用，其余模块正常 |

**退出条件**：`verify-deploy.ps1` 全绿（11 类血缘 + C1–C10）；`check:deliver` 通过；离线演练通过。

### 10.8 全阶段回归清单（每次阶段收尾都跑）

| 编号 | 回归项 | 方式 |
| --- | --- | --- |
| R1 | 既有治理模块可用 | 抽查 `/governance/overview`、元数据采集、血缘页 |
| R2 | 智慧运维可用 | 抽查 `/ops/overview`、`/ops/model`、`/ops/adaptive` |
| R3 | 电源管理可用 | 抽查 `/power/overview`、`/power/alert` |
| R4 | 3D 与首页可用 | 登录后首页、3D 场景加载正常 |
| R5 | 工单链路可用 | `npm run acceptance:ticket` |
| R6 | 数据一致性 | `GET /api/algo/v1/consistency/check` 全绿 |
| R7 | 离线自检 | `powershell -File scripts/verify-deploy.ps1` |
| R8 | 交付门禁 | `npm run check:deliver` |

### 10.9 验收用例矩阵（关键 12 条）

| 用例 | 阶段 | 前置 | 步骤 | 预期 |
| --- | --- | --- | --- | --- |
| U-01 | A0 | 空库 | 登录看总览 | 空态正确，无报错 |
| U-02 | A0 | viewer 登录 | 调写接口 | 403 + 审计 |
| U-03 | A1 | 存量模型 | 回填后查列表 | 覆盖率 100% |
| U-04 | A1 | — | 重复登记 | 409 中文提示 |
| U-05 | A2 | 无评估 | 执行门禁 | `insufficient` |
| U-06 | A2 | 指标不达标 | 执行门禁 | `blocked` + 原因可读 |
| U-07 | A2 | 通过门禁 | 自审自批 | 拒绝 |
| U-08 | A3 | 影子漂移 | 提升灰度 | 409 并说明原因 |
| U-09 | A3 | 已全量 | 回滚 | 版本回退，审计留痕 |
| U-10 | A4 | 有评估 | 对比两页数值 | 完全一致 |
| U-11 | A5 | 构造孤儿资产 | 一致性检查 | 检出失败项 |
| U-12 | A5 | 离线环境 | 全流程演练 | 登记到回滚全部成功 |

### 10.10 风险与降级

| 风险 | 影响 | 降级策略 |
| --- | --- | --- |
| 算法侧无法提供归因 | 一级风险无法上线 | 允许以 `rule_trace` 替代，降低风险等级并记录偏差 |
| 算法运行时不可达 | 门禁 `insufficient` | 门禁转离线评估模式，仅允许 `shadow` |
| 数据集样本不足 | 门禁无法 pass | 明确阻断并生成样本补充任务，不得放宽阈值掩盖 |
| 影子差异持续偏高 | 提升被阻断 | 保持 `shadow`，转再训练流程 |
| 历史算法无 manifest | 无法门禁 | 降级登记为 `legacy`，仅允许 `assist`，限期补齐 |
| 审计表膨胀 | 查询变慢 | 按季度归档到冷表，保留策略与 `ops_oper_log` 一致 |

---

## 11 文件与变更清单

| 类型 | 路径 | 说明 |
| --- | --- | --- |
| 新增 | `server/algo/index.js` | `/api/algo/v1` 路由装配、鉴权、审计 |
| 新增 | `server/algo/config.js` / `db.js` | 复用 ops 连接池；迁移由 `server/ops/migrate.js` 统一执行 |
| 新增 | `server/algo/engines/state-machine.js` | 生命周期状态机（纯函数） |
| 新增 | `server/algo/engines/gate.js` | 门禁判定（纯函数 + 规则匹配） |
| 新增 | `server/algo/engines/leak-check.js` | 数据集划分与泄漏校验 |
| 新增 | `server/algo/engines/manifest.js` | manifest 解析与校验 |
| 新增 | `server/algo/modules/{asset,package,gate,approval,release,shadow,explain,catalog,consistency}.js` | 领域路由 |
| 新增 | `server/ops/sql/019_algo_governance.sql` | 9 张 `algo_*` 表（由既有迁移器扫描执行） |
| 新增 | `server/ops/sql/020_algo_seed_gate.sql` | 门禁规则基线种子（10 条） |
| 新增 | `server/governance/sql/014_seed_algo_permission.sql` | `algo:*` 权限点与四角色映射（权限表在 `itop_dg`，故由治理迁移器执行） |
| 新增 | `server/ops/sql/021~025_*.sql` | 存量回填、门禁规则补充、演示数据、只读视图、血缘回填 |
| 修改 | `server/create-app.js` | 挂载 `/api/algo/v1`，纳入 `/api/_routes` |
| 修改 | `server/governance/engines/lineage.js` | 新增 4 类节点与详情解析 |
| 修改 | `scripts/verify-deploy.ps1` | 血缘 11 类校验 + C1–C10 |
| 修改 | `config/routes.ts` | `/algorithm` 下 7 个子路由 |
| 修改 | `src/locales/zh-CN/menu.ts`、`en-US/menu.ts` | 菜单文案 |
| 修改 | `src/access.ts` | `canAlgo` 权限 |
| 新增 | `src/services/algo/*.ts` | 接口封装 |
| 新增 | `src/pages/Algorithm/{Overview,Asset,Package,Gate,Release,Evaluate,Audit}/index.tsx` | 7 个页面 |
| 修改 | `docker-compose.yml` / `一键部署.cmd` / `.env.example` | `ALGO_ENABLED`、`ALGO_*` 变量与默认值 |
| 新增 | `server/__tests__/algo.*.test.js` | 单元与集成测试 |
| 修改 | `docs/schema-changelog.md` | 新增表与字段记录 |
| 修改 | `package.json` | `test:algo`、`test:algo:db` |

---

## 12 配套输出物清单

1. 算法资产元数据规范（含 `algo_asset` 字段口径）
2. 算法包 manifest 规范与校验规则
3. 算法风险分级与执行模式矩阵说明
4. 算法门禁规则基线表（规则编码、阈值、适用范围）
5. 算法评估指标口径表（含单位、窗口、样本下限）
6. 数据集划分与泄漏校验规范
7. 算法审批与发布管理办法（含双人复核、iTop 变更关联）
8. 算法运行时契约说明（healthz/predict/explain/feedback）
9. 一致性自检清单（C1–C10）与离线部署自检说明
10. 算法治理看板需求说明

---

## 13 总结

本版在保留 V1.2“以标准化、平台化方式完成算法全生命周期管控，保障数字孪生所调用算法可信、可控、有效”总体思路的前提下，做了三件事：

1. **把不可交付的技术假设换成可交付的实现**：以 `ops_model` 为唯一模型台账，以算法包契约替代 MLflow/BentoML，以 `ops_feature`/`ops_scene_dataset` 替代 Feast/DVC，以 `drift.js` 替代 Evidently，以平台调度器替代 Airflow，全部能力落在现有单容器 + MySQL + 离线交付形态内；
2. **把“开发—测试—准入—上线—持续评估—迭代”闭环变成可机检的流程**：算法包 manifest、溯源四元组、七类门禁规则、状态机、双人复核、影子对比、C1–C10 一致性校验，全部有明确字段、接口与失败语义；
3. **把重复建设改成复用加增强**：注册、评估、漂移、再训练、灰度、自治认证一律复用智慧运维 I0–I4，算法治理只新增治理域能力（风险矩阵、门禁、审批、发布轨迹、可解释留存、能力目录）。

按本版实施，算法治理可在现有平台内形成“登记有据、准入有门、发布有痕、衰减有感、风险有控、下线有序”的闭环，并与数据治理、智慧运维、电源管理保持同一套交付与审计口径。

---

## 附录 A：V1.2 章节处置对照

| V1.2 章节 | 处置 | 去向 |
| --- | --- | --- |
| 1.1 建设背景 | 保留原意 | 1.1 / 0.1 |
| 1.2 建设目标（7 条） | 重写为可验收目标 | 1.2 G1–G7 |
| 1.3 范围与边界 | 收敛并补齐边界 | 1.3 / 1.4 / 1.5 |
| 2 总体架构（五层） | 保留分层，替换承载 | 2.1–2.4 |
| 3.1 开源组件梳理 | 压缩为等价实现对照 | 2.5 |
| 3.2 最终推荐组合 | 废止 | 2.5（结论替换） |
| 3.3 选型风险 | 部分保留 | 10.4 |
| 4.1–4.6 典型算法解析 | 保留并补充治理要求 | 第 6 章 |
| 5 算法开发模块 | 降级为算法包契约 | 第 4 章 |
| 6 算法测试模块 | 升级为可执行门禁 | 5.3 / 第 6 章 |
| 6.2 测试数据集管理 | 并入样本隔离与冻结 | 9.3 |
| 6.3 准入判定规则 | 规则化 | 3.3.3 / 5.3 |
| 7.1 资产注册 | 复用 `ops_model` + 扩展 | 5.1 / 3.3.1 |
| 7.2 生命周期 | 状态机化 | 5.2 |
| 7.3 评估与漂移 | 复用不重建 | 5.5 |
| 7.4 可解释与风险 | 契约化 + 矩阵化 | 5.6 / 5.7 |
| 7.5 审计 | 复用 `ops_oper_log` | 5.8 |
| 7.6 服务网关 | 契约 + 目录 + 调用方分流 | 4.3 / 5.4 / 5.9 |
| 8 实施步骤 | 改为阶段门禁 | 第 10 章 |
| 9 风险分析 | 保留并补降级 | 10.4 |
| 10 输出物清单 | 扩充 | 第 12 章 |
| 11 总结 | 重写 | 见文末 |

---

## 附录 B：manifest 示例

```json
{
  "algo_code": "MODEL-S-05",
  "version": "1.2.0",
  "kind": "ml",
  "runtime_type": "external-http",
  "entrypoint": "POST /predict",
  "explain_endpoint": "POST /explain",
  "env_baseline": "py311-offline-v3",
  "risk_level": 2,
  "exec_mode": "assist",
  "features": [
    { "code": "cpu_avg_15m", "version": 2 },
    { "code": "mem_avg_15m", "version": 2 }
  ],
  "datasets": [
    { "dataset_code": "DS-S-05", "version": 1, "checksum": "9f2c…" }
  ],
  "metrics": {
    "accuracy": 0.83,
    "mae": 4.2,
    "p95_latency_ms": 420
  },
  "requirements": "numpy==1.26.4\npandas==2.2.2",
  "compliance": { "licenses": ["BSD-3-Clause", "Apache-2.0"], "sbom": "sbom-S05-1.2.0.json" }
}
```

---

## 附录 C：开发注意事项（源自项目既有教训）

1. 路由注册：常量路径必须放在参数路径之前，避免被动态路由吞掉；
2. 错误码：沿用 `ALG-4xxx` 分段，禁止自定义未登记前缀；
3. 字段白名单：动态字段名必须白名单 + 反引号拼接，其余全部参数化；
4. 唯一键：一律包含 `deleted`，否则逻辑删除后无法重建；
5. 迁移：`IF NOT EXISTS` + `INSERT IGNORE`，禁止修改已执行脚本；
6. 时区：容器 `TZ=Asia/Shanghai`，时间写入统一格式，禁止 UTC 混写；
7. 演示数据：默认查询排除，显式 `includeDemo=1` 才包含；门禁与评估禁止使用演示数据；
8. 审计：写操作与业务同事务；执行类接口必须幂等；
9. 外部调用：5s 超时、2 次重试、内网白名单、失败降级不阻断主流程；
10. 页面：枚举中文映射、30 秒轮询、空值与 `insufficient` 区分展示、表格横向滚动。

---

## 附录 D：术语与枚举对照

| 技术标识 | 界面用语 |
| --- | --- |
| `shadow` | 影子 |
| `canary` | 灰度 |
| `active` | 全量 |
| `rolled_back` | 已回滚 |
| `retired` | 已下线 |
| `simulate` | 仿真推演 |
| `assist` | 辅助建议 |
| `auto` | 自动决策 |
| `pass` / `blocked` / `insufficient` | 通过 / 已阻断 / 样本不足 |
| `dry-run` | 预执行 |

---


