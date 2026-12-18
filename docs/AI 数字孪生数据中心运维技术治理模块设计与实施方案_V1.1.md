# AI 数字孪生数据中心运维技术治理模块设计与实施方案

## 文档信息

| 项目 | 内容 |
| ---- | ---- |
| 文档名称 | AI 数字孪生数据中心运维技术治理模块设计与实施方案 |
| 文档版本 | V1.1（修订版，替代 V1.0 功能设计稿） |
| 修订日期 | 2026-12-10 |
| 适用范围 | 湖仓一体数据中心、数据中心数字孪生、AIOps 智慧运维平台 |
| 配套体系 | 运维数据治理、运维算法治理、运维技术治理三位一体 |
| 实际对接底座 | 3d-datacenter 平台（React 19 + Ant Design Pro 5 + Node/Express + MySQL 8）、iTop 工单、可选 VictoriaMetrics |
| 文档定位 | 在现有平台交付形态内可落地的技术治理**实施级**方案：含数据模型、扫描结果导入契约、门禁规则、接口清单、前端页面、分阶段验收与文件级变更清单 |
| 修订原则 | 保留 V1.0 的业务目标与治理对象；删除离线环境无法交付的扫描器/CMDB/元数据平台依赖；把能力落到平台内可实现的表、接口、门禁与页面；与数据治理、算法治理共用底座，消除重复建设 |

> 术语与口径：界面用语统一中文（如“技术资产台账”“准入预检”“基线偏离”），技术标识仅保留在运维提示中；时间统一 `Asia/Shanghai`，格式 `YYYY-MM-DD HH:mm:ss`。

---

## 0 修订说明与可行性评估

### 0.1 修订依据

V1.0 的治理方向成立，但其技术底座与本平台真实交付形态存在系统性偏差，若按原文实施，阶段一会卡在扫描工具、NetBox 与 OpenMetadata 的集成上。本次修订依据三条事实来源：

1. 平台真实运行形态：单容器 Node 运行时 + MySQL 8 + 离线镜像交付（见 [Dockerfile](file:///d:/AIOPS_3D/3d-datacenter/Dockerfile)、[docker-compose.yml](file:///d:/AIOPS_3D/3d-datacenter/docker-compose.yml)）；
2. 平台既有能力：数据治理资产/元数据/血缘/审计、智慧运维设备与采集、iTop 工单、租约锁调度、权限体系均已落地；
3. 算法治理 A0–A5 已交付：`algo_*` 表、门禁/审批/发布/评估/漂移/血缘/审计全套机制可作为技术治理的实现范式。

### 0.2 交付形态事实核对

| 事实项 | V1.0 假设 | 平台实际 | 影响 |
| --- | --- | --- | --- |
| 运行时 | 可部署 Python 扫描服务 | 仅 `node:20-alpine`，运行依赖 express / mysql2 / snmp-native / modbus-serial | Trivy、ScanCode、FOSSA、Syft 无法内置 |
| 编排 | 可接 CI/CD 流水线 | 无 Gitea / GitLab CI / ArgoCD | 卡点改为“发布前门禁接口 + 制品摘要校验” |
| 元数据/血缘 | OpenMetadata 同步 | 已有 `dg_metadata`、`dg_asset`、`dg_lineage` | 复用现有元数据与血缘，禁止第二平台 |
| 资产台账 | iTop / NetBox 扩展字段 | iTop 是工单系统；NetBox 未部署；已有 `dg_asset`、`ops_device` | “在 iTop 扩展台账”会形成第二权威源 |
| 监控大盘 | Prometheus + Grafana | 未部署；可选 VictoriaMetrics 仅存指标 | 治理看板由平台页面实现 |
| 审计 | OpenSearch | 已有 `ops_oper_log` + 审计中间件 | 复用既有审计，不新建存储 |
| 容器隔离扫描 | Docker per 任务 | 平台自身在容器内且离线，无 DinD/K8s | 扫描执行层不可交付，改为结果导入 |
| 数据库 | 未约束 | MySQL 8 单实例，含 `itop` / `itop_dg` / `itop_ops` | 复用 `itop_ops`，不新建 schema |

### 0.3 三维可行性结论

| 维度 | 结论 | 依据 | 处置 |
| --- | --- | --- | --- |
| 技术可行性 | 治理层**高**；扫描执行层**低**；CI 卡点**中** | 组件不可内置；治理机制（幂等迁移、审计、鉴权、调度、逻辑删除）齐备 | 治理层直接建；扫描/发现转为“导入契约 + 可执行门禁” |
| 功能可行性 | 台账、准入、变更、风险闭环、信创、看板**可行**；自动扫描、自动发现、自动月报**需降级** | 已有工单、审计、调度、血缘、权限可复用 | 保留业务目标，收敛实现形态 |
| 数据一致性 | 双台账并存**不可行**；单一权威源下**可行** | `dg_asset`、`ops_device`、`algo_asset` 已存在 | `tech_asset` 为技术治理权威，其余仅映射/引用 |
| 可实施性 | V1.0 需修订后实施 | 存在 7 处事实冲突与 3 处不可执行表述 | 以本 V1.1 作为实施依据 |

### 0.4 关键冲突与处置决策

| 编号 | V1.0 主张 | 冲突点 | 本版决策 |
| --- | --- | --- | --- |
| D1 | 部署 Trivy / ScanCode / FOSSA 自动扫描 | 需 Python/二进制、规则库更新与公网 | 不引入；定义“扫描结果导入契约”，平台只做校验、分级、闭环与留痕 |
| D2 | iTop / NetBox 扩展技术资产台账 | 与 `dg_asset`/`ops_device` 形成双台账 | 新建 `tech_asset` 为唯一权威；设备引用 `ops_device`，数据资产 1:1 映射 `dg_asset` |
| D3 | OpenMetadata 同步技术资产 | 组件未部署，双写必然不一致 | 血缘/元数据复用 `dg_lineage`、`dg_metadata`；技术依赖新增 `component` 节点 |
| D4 | Gitea / ArgoCD 管控变更发布 | 平台无流水线与 Git 服务 | 登记 `commit_sha` + 制品 `sha256`/`image_digest`，发布前调用门禁接口 |
| D5 | 打分模型人工评审 | 无权重、阈值、通过条件，不可审计 | 规则表 `tech_gate_rule`（字段+比较符+阈值+必需+权重）+ 自动预检结论 |
| D6 | 自动资产发现（容器平台 API） | 离线环境无平台 API、无 DinD | 基线清单导入 + 在册资产 diff 巡检 + 漏登告警 |
| D7 | 月度技术治理报告自动生成 | 无报表引擎 | 定时快照 + 模板化 CSV/HTML 导出，人工复核后发布 |
| D8 | 漏洞扫描执行与风险分级 | 无扫描执行环境 | 外部扫描结果导入，平台负责分级规则、处置状态机与工单闭环 |
| D9 | 信创适配“登记状态” | 无证据无法审计 | 适配矩阵 + 证据 `sha256` + 报告编号，缺证据判 `insufficient` |
| D10 | Prometheus / Grafana 看板 | 未部署 | 平台页面 + `/overview` 聚合接口 + 短缓存 |
| D11 | 变更审计独立存储 | 与 `ops_oper_log` 重复 | 复用 `ops_oper_log`，按 `resource=tech-*` 检索与导出 |
| D12 | 风险接受散落在流程说明 | 无到期约束 | 新增 `tech_exception`，例外必须审批且到期自动失效 |

### 0.5 七条硬性原则（本模块必须遵守）

1. **单一权威源**：技术资产/版本/基线以 `tech_*` 为准；设备以 `ops_device` 为准；数据资产以 `dg_asset` 为准；技术依赖以 `dg_lineage` 为准。禁止保存副本属性。
2. **不重复建设**：工单复用 iTop，审计复用 `ops_oper_log`，权限复用 `dg_sys_*`，调度复用 `scheduler-lock.js`，元数据/血缘复用数据治理。
3. **证据不足即 `insufficient`**：无 SBOM、无有效扫描、无信创证据、无许可证判定时，结论必须是 `insufficient`，禁止默认通过。
4. **门禁可执行**：所有准入/发布条件必须是“字段 + 比较符 + 阈值 + 是否必需”，由接口计算并留痕，不做口头判定。
5. **默认安全**：高危/严重漏洞未闭环、许可证黑名单、EOL 版本默认阻断生产基线；例外需审批且到期自动失效。
6. **全链路留痕**：登记、准入、变更、扫描导入、漏洞处置、例外、下线全部写审计，写操作与业务同事务。
7. **离线可交付**：不新增中间件、不新增基础镜像、不产生公网请求；扫描/清单类输入一律走文件导入。

### 0.6 与 V1.0 的章节差异

| V1.0 内容 | 本版处置 |
| --- | --- |
| 3.1 资产台账（含版本属性） | 拆为 `tech_asset` + `tech_asset_version` + `tech_artifact`，见 3.2 |
| 3.2 准入多维度打分 | 规则化预检 + 人工评分权重，见 5.1、5.2 |
| 3.3 版本/变更/部署 | 环境基线 + 变更单 + 回滚预案 + 制品摘要，见 5.3、6.4 |
| 3.4 供应链/许可证/漏洞 | 扫描导入契约 + 风险分级 + 处置状态机，见 4.2、6.5 |
| 3.5 规范/技术债务 | 规范库 + 可机读基线 + 债务台账，见 6.6 |
| 3.6 信创适配 | 适配矩阵 + 证据校验和，见 6.7 |
| 3.7 看板 | 平台页面 + 聚合接口，见 8 |
| 第 4 章 开源选型表 | 改为“能力等价映射”，见 2.6 |
| 第 5 章 四阶段规划 | 重排为 T0–T4，与 A0–A5 节奏对齐，见 10 |
| 未提及 | 新增数据一致性机检 T1–T10、权限矩阵、非功能约束、文件级变更清单 |

---

## 1 定位、范围与边界

### 1.1 模块定位

技术治理为与数据治理、算法治理并列的治理域，在平台内落地为：

| 维度 | 取值 |
| --- | --- |
| 前端一级菜单 | 「技术治理」，路由前缀 `/tech` |
| 接口域 | `/api/tech/v1`，与 `/api/governance/v1`、`/api/ops/v1`、`/api/power/v1`、`/api/algo/v1` 同级 |
| 数据库 | 复用 `itop_ops` schema，新增 `tech_*` 表；权限与元数据在 `itop_dg` |
| 权限域 | 新增 `tech:read` / `tech:write` / `tech:execute` / `tech:export` |
| 运行形态 | 随主容器启动，`TECH_ENABLED=false` 时不挂载路由，前端菜单提示“未启用” |

### 1.2 建设目标（量化）

| 编号 | 目标 | 验收口径 |
| --- | --- | --- |
| G1 | 统一技术资产台账，一物一码、版本可追溯 | 存量组件登记率 100%，每个资产可反查版本、制品、依赖、扫描与责任人 |
| G2 | 准入与基线可执行 | 违规引入 100% 被 `blocked`，生产版本 100% 在基线内 |
| G3 | 供应链风险闭环 | 高危/严重漏洞闭环率 100%，许可证黑名单命中 0 |
| G4 | 变更与部署可控 | 生产变更单关联率 100%，回滚预案完整率 100% |
| G5 | 信创与债务可审计 | 信创证据完整率 100%，技术债务整改按期率可统计 |
| G6 | 不重复建设、离线可交付 | 无新增中间件/镜像；扫描与清单均通过导入 |
| G7 | 治理过程可追溯 | 全部写操作可按人/时间/对象检索与导出 |

> 说明：G3/G5 的业务效果依赖真实存量数据积累，**不得用演示数据验收**；本模块验收只针对“能力可用、口径正确、留痕完整”。

### 1.3 覆盖范围

| 资产类别 | 典型对象 | 子类型示例 |
| --- | --- | --- |
| 基础设施类 | 采集网关、服务器、存储、网络设备、动环硬件 | gateway / server / storage / network / environment |
| 基础软件类 | 操作系统、数据库、时序库、消息队列、缓存 | os / database / tsdb / mq / cache |
| 平台组件类 | 调度、元数据、监控告警、质量、血缘、数字孪生引擎 | scheduler / metadata / monitoring / quality / lineage / twin |
| 自研资产 | 采集服务、诊断服务、孪生渲染、自动化脚本、算子、配置包 | service / script / operator / config |
| 交付资产 | Docker 镜像、部署包、Helm 包、SDK、文档、架构图 | image / package / helm / sdk / doc |

### 1.4 与其它模块的边界

| 能力 | 归属 | 技术治理职责 |
| --- | --- | --- |
| 设备资产、拓扑 | 智慧运维 `ops_device` | 只引用设备 ID，不复制设备属性 |
| 数据资产、元数据、血缘 | 数据治理 `dg_asset` / `dg_metadata` / `dg_lineage` | 技术资产 1:1 映射；技术依赖写 `dg_lineage` 的 `component` 节点 |
| 模型/算法版本 | 算法治理 `algo_asset` / `ops_model` | 记录算法服务依赖的技术组件，不复制模型台账 |
| 工单与审批 | iTop | 准入、变更、漏洞处置建单并回写单号 |
| 扫描执行 | 外部扫描器（离线） | 只接收结果并校验证据，不执行扫描 |
| 指标监控 | 智慧运维 / VictoriaMetrics | 只读引用组件运行指标，不做采集 |

### 1.5 本模块不负责

1. 漏洞扫描器、SBOM 生成器的执行与规则库更新；
2. 代码托管、CI/CD 流水线执行；
3. 容器平台编排与运行时调度；
4. 设备资产台账的原始维护；
5. 商业许可证采购与合同管理（仅做合规判定与台账）。

---

## 2 总体架构

### 2.1 分层架构

| 层 | 实际承载 | 说明 |
| --- | --- | --- |
| 输入层 | 扫描批次导入、基线清单导入、人工申报 | 全部离线文件或页面表单 |
| 治理核心层 | `tech_asset`、`tech_asset_version`、`tech_baseline`、`tech_admission`、`tech_change`、`tech_scan`、`tech_vulnerability`、`tech_debt`、`tech_xinchuang`、`tech_exception` | 本模块新增主体 |
| 判定层 | `tech_gate_rule` + 一致性机检 T1–T10 | 规则计算、证据校验、结论输出 |
| 输出层 | 治理看板、CSV/HTML 导出、iTop 工单、审计 | 复用平台能力 |
| 支撑层 | Express 路由、鉴权、审计、调度、迁移 | 全部现成 |

### 2.2 端到端链路

```
资产申报/导入(tech_asset)
  → 版本与制品登记(tech_asset_version / tech_artifact)
  → 扫描结果导入(tech_scan：SBOM/许可证/CVE)
  → 准入预检 + 人工评分(tech_admission)
  → 审批(iTop 建单 + 回写单号)
  → 基线纳管(tech_baseline)
  → 变更申请(tech_change：影响面 + 回滚预案)
  → 审批 → 执行 → 基线更新
  → 漏洞/债务/信创持续巡检
  → 例外审批(tech_exception，到期失效)
  → 下线归档(retired，审计永久保留)
```

**溯源四元组**：`asset_code` + `version` + `artifact.sha256` + `scan_no`，缺一不成立。

### 2.3 与既有模块的能力映射

| 技术治理能力 | 现有实现 | 复用方式 |
| --- | --- | --- |
| 工单 | [itop.js](file:///d:/AIOPS_3D/3d-datacenter/server/ops/linkage/itop.js) | 准入/变更/漏洞处置建单，回写单号 |
| 审计 | `ops_oper_log` + 审计中间件 | 写操作同事务留痕，检索/导出 |
| 调度 | [scheduler-lock.js](file:///d:/AIOPS_3D/3d-datacenter/server/ops/engines/scheduler-lock.js) | 每日基线偏离、漏洞到期、例外过期 |
| 血缘 | [lineage.js](file:///d:/AIOPS_3D/3d-datacenter/server/governance/engines/lineage.js) | 新增 `component` 节点承载技术依赖 |
| 权限 | `dg_sys_permission` | 新增 `tech:*` 四权限 |
| 审计导出 | [audit.js](file:///d:/AIOPS_3D/3d-datacenter/server/algo/engines/audit.js) | 复用 CSV 转义与时间归一化纯函数 |
| 机检 | [consistency.js](file:///d:/AIOPS_3D/3d-datacenter/server/algo/engines/consistency.js) | 沿用“失败条数 + 证据 + 修复建议”结构 |
| 自检 | [verify-deploy.ps1](file:///d:/AIOPS_3D/3d-datacenter/scripts/verify-deploy.ps1) | 扩展节点类型与 T1–T10 |

### 2.4 部署与资源约束

| 约束项 | 取值 |
| --- | --- |
| 进程 | 与主应用同容器，`TECH_ENABLED` 控制挂载 |
| 依赖 | 仅纯 JS；不新增镜像 |
| 存储 | SBOM/CVE 明细存 JSON 列，单条 ≤64KB，超限拆分批次 |
| 导入文件 | 单批 ≤5MB，格式 JSON/CSV，导入前校验 `sha256` |
| 外部调用 | 仅内网 iTop；超时 5s、重试 2 次，禁止公网地址 |

### 2.5 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `TECH_ENABLED` | `true` | 模块总开关，false 时不挂载路由 |
| `TECH_SCAN_MAX_BYTES` | `65536` | 单条扫描明细 JSON 上限 |
| `TECH_SCAN_VALID_DAYS` | `90` | 扫描结果有效期，超期判 `insufficient` |
| `TECH_EXPORT_MAX_ROWS` | `20000` | CSV 导出上限 |
| `TECH_OVERVIEW_CACHE_SEC` | `15` | 看板缓存 |

### 2.6 能力等价映射（替代 V1.0 开源选型表）

| V1.0 组件 | 本项目等价实现 | 能力差异 | 残余风险 |
| --- | --- | --- | --- |
| Trivy / CycloneDX | `tech_scan` 导入契约 + 证据校验和 | 不执行扫描 | 结果时效与真实性依赖外部 |
| ScanCode / FOSSA | `tech_license_rule` + 许可证清单导入 | 无源码级识别 | 需扫描侧提供许可证清单 |
| iTop / NetBox | `tech_asset` + `dg_asset` 映射 + iTop 工单 | 不做资产发现 | 漏登需清单 diff 巡检 |
| Gitea / ArgoCD | 制品摘要 + 发布门禁接口 | 无流水线执行 | 卡点依赖发布方主动调用 |
| OpenMetadata | `dg_metadata` + `dg_lineage` | 无自动采集 | 依赖显式上报 |
| Prometheus / Grafana | 平台看板 + 指标表 | 无自由查询 | 指标固定 |
| OpenSearch | `ops_oper_log` | 无全文检索 | 按字段检索 |

---

## 3 数据模型设计

### 3.1 复用与新增总览

| 类别 | 对象 | 动作 |
| --- | --- | --- |
| 复用 | `ops_device`、`dg_asset`、`dg_metadata`、`dg_lineage`、`ops_oper_log`、`dg_sys_permission`、`ops_schema_version` | 只读或引用，不修改结构（`dg_lineage` 仅扩展节点类型定义） |
| 新增 | `tech_asset`、`tech_asset_version`、`tech_artifact`、`tech_baseline`、`tech_admission`、`tech_gate_rule`、`tech_change`、`tech_scan`、`tech_vulnerability`、`tech_license_rule`、`tech_debt`、`tech_xinchuang`、`tech_exception` | 本模块主体 |

### 3.2 核心表结构

**tech_asset（技术资产主表）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| asset_code | VARCHAR(64) NOT NULL | 一物一码，全局唯一 |
| asset_name | VARCHAR(128) NOT NULL | 名称 |
| category | VARCHAR(24) NOT NULL | infra/software/platform/self_dev/delivery |
| sub_type | VARCHAR(32) | database/mq/cache/gateway 等 |
| provider_type | VARCHAR(16) NOT NULL | open_source/commercial/self_dev |
| license_code | VARCHAR(64) | 关联 `tech_license_rule` |
| current_version | VARCHAR(64) | 冗余当前版本，仅用于列表，权威在版本表 |
| criticality | TINYINT NOT NULL DEFAULT 3 | 1 核心 / 2 重要 / 3 一般 |
| lifecycle_status | VARCHAR(16) NOT NULL DEFAULT 'draft' | draft/approved/in_use/deprecated/retired |
| xinchuang_flag | TINYINT DEFAULT 0 | 是否信创 |
| risk_level | TINYINT DEFAULT 3 | 1 高 / 2 中 / 3 低 |
| owner | VARCHAR(64) | 责任人 |
| department | VARCHAR(64) | 归属部门 |
| dg_asset_id | BIGINT NULL | 映射数据治理资产 |
| ops_device_id | BIGINT NULL | 映射设备台账 |
| description | VARCHAR(512) | 用途说明 |
| deleted | TINYINT DEFAULT 0 | 逻辑删除 |
| create_by / create_time / update_by / update_time | — | 审计字段 |

唯一键：`uk_asset_code(asset_code)`；索引：`idx_category_status(category, lifecycle_status)`、`idx_owner(owner)`、`idx_dg_asset(dg_asset_id)`。

**tech_asset_version（不可变版本行）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| asset_id | BIGINT NOT NULL | 关联资产 |
| version | VARCHAR(64) NOT NULL | 语义化版本 |
| release_date | DATE | 发布/上线日期 |
| eol_date | DATE NULL | 停止维护日期 |
| image_digest | VARCHAR(128) NULL | 镜像 digest（sha256:...） |
| artifact_checksum | CHAR(64) NULL | 主制品 sha256 |
| status | VARCHAR(16) DEFAULT 'draft' | draft/verified/baseline/deprecated |
| verified_by / verified_at | — | 校验人与时间 |
| notes | VARCHAR(512) | 备注 |

唯一键：`uk_asset_version(asset_id, version)`；索引：`idx_eol(eol_date)`。

**tech_artifact（制品与证据）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| asset_version_id | BIGINT NOT NULL | 关联版本 |
| artifact_type | VARCHAR(16) NOT NULL | image/helm/sdk/package/config/doc |
| uri | VARCHAR(512) NOT NULL | 内网存储引用，禁止公网 |
| sha256 | CHAR(64) NOT NULL | 制品摘要 |
| size_bytes | BIGINT | 大小 |
| sbom_checksum | CHAR(64) NULL | SBOM 证据校验和 |
| signature_status | VARCHAR(16) DEFAULT 'unsigned' | unsigned/signed/verified |
| create_time | DATETIME | 登记时间 |

唯一键：`uk_artifact(asset_version_id, artifact_type, uri(191))`。

**tech_baseline（环境基线，当前态）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| environment | VARCHAR(16) NOT NULL | prod/staging/test |
| asset_id | BIGINT NOT NULL | 资产 |
| baseline_version | VARCHAR(64) NOT NULL | 基线版本 |
| enforced | TINYINT DEFAULT 1 | 是否强制 |
| effective_from | DATETIME NOT NULL | 生效时间 |
| change_no | VARCHAR(64) NULL | 关联变更单 |
| create_by / create_time / update_by / update_time | — | 审计字段 |

唯一键：`uk_env_asset(environment, asset_id)`；历史通过 `tech_change` 与审计追溯。

**tech_admission（准入申报与结论）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| apply_no | VARCHAR(64) NOT NULL | 申请单号 |
| asset_id | BIGINT NULL | 已登记资产；新引入可为空 |
| asset_code / asset_name | VARCHAR | 申报信息 |
| category / sub_type / provider_type / license_code / version | — | 申报属性 |
| purpose | VARCHAR(512) | 用途 |
| alternatives | VARCHAR(512) | 替代方案 |
| auto_check_json | JSON | 预检明细（规则码、实际值、阈值、结论） |
| auto_check_result | VARCHAR(16) | pass/blocked/insufficient |
| manual_scores_json | JSON | 人工评分（维度、权重、得分、评审人） |
| total_score | DECIMAL(5,2) NULL | 加权总分 |
| conclusion | VARCHAR(16) DEFAULT 'pending' | pending/approved/rejected/expired |
| reviewers_json | JSON | 评审人列表 |
| itop_ticket_id | VARCHAR(64) NULL | 工单号 |
| applied_by / applied_at / reviewed_at / expire_at | — | 流程时间 |
| deleted | TINYINT DEFAULT 0 | 逻辑删除 |

唯一键：`uk_apply_no(apply_no)`；索引：`idx_conclusion_time(conclusion, applied_at)`。

**tech_gate_rule（可执行门禁规则）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| rule_code | VARCHAR(48) NOT NULL | 规则编码，如 LIC-001 |
| rule_name | VARCHAR(128) NOT NULL | 名称 |
| dimension | VARCHAR(24) NOT NULL | security/license/xinchuang/ops/compliance/performance |
| field | VARCHAR(64) NOT NULL | 取值字段：cve_high_open、license_policy、eol_date、sbom_present 等 |
| operator | VARCHAR(8) NOT NULL | eq/ne/gt/gte/lt/lte/in/not_in/exists |
| threshold | VARCHAR(128) NULL | 阈值 |
| required | TINYINT DEFAULT 1 | 是否必需 |
| weight | INT DEFAULT 0 | 人工评分权重 |
| enabled | TINYINT DEFAULT 1 | 是否启用 |
| description | VARCHAR(512) | 说明 |

唯一键：`uk_rule_code(rule_code)`。

**tech_change（变更单）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| change_no | VARCHAR(64) NOT NULL | 变更单号 |
| asset_id | BIGINT NOT NULL | 资产 |
| environment | VARCHAR(16) NOT NULL | 目标环境 |
| change_type | VARCHAR(16) NOT NULL | upgrade/config/rollback/retire |
| from_version / to_version | VARCHAR(64) | 版本变化 |
| risk_level | TINYINT NOT NULL | 1 高 / 2 中 / 3 低 |
| impact_json | JSON | 依赖影响面（来自 `dg_lineage`） |
| rollback_plan | TEXT NOT NULL | 回滚预案，高风险必填 |
| approval_status | VARCHAR(16) DEFAULT 'pending' | pending/approved/rejected |
| itop_ticket_id | VARCHAR(64) NULL | 工单号 |
| execute_status | VARCHAR(16) DEFAULT 'pending' | pending/success/failed/rolled_back |
| executed_at / executed_by | — | 执行信息 |
| reason | VARCHAR(512) | 变更原因 |
| deleted | TINYINT DEFAULT 0 | 逻辑删除 |

唯一键：`uk_change_no(change_no)`；索引：`idx_asset_env(asset_id, environment)`。

**tech_scan（扫描批次）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| scan_no | VARCHAR(64) NOT NULL | 批次号 |
| target_type | VARCHAR(16) NOT NULL | image/package/code/container |
| target_ref | VARCHAR(255) NOT NULL | 目标引用（镜像名、包名） |
| target_digest | VARCHAR(128) NULL | 目标摘要 |
| scanner | VARCHAR(64) NOT NULL | 扫描器名称 |
| scanner_version | VARCHAR(32) | 扫描器版本 |
| rule_version | VARCHAR(32) | 规则库版本 |
| scan_time | DATETIME NOT NULL | 扫描时间 |
| sbom_json | JSON | SBOM 明细（≤64KB） |
| license_json | JSON | 许可证清单 |
| cve_json | JSON | CVE 清单 |
| evidence_checksum | CHAR(64) NOT NULL | 导入文件 sha256 |
| source | VARCHAR(16) DEFAULT 'import' | import/manual |
| imported_by / create_time | — | 导入信息 |
| deleted | TINYINT DEFAULT 0 | 逻辑删除 |

唯一键：`uk_scan_no(scan_no)`；索引：`idx_digest_time(target_digest, scan_time)`。

**tech_vulnerability（漏洞与处置）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| scan_id | BIGINT NOT NULL | 来源批次 |
| asset_id | BIGINT NULL | 映射资产 |
| cve_id | VARCHAR(32) NOT NULL | CVE 编号 |
| severity | VARCHAR(16) NOT NULL | critical/high/medium/low |
| component / component_version | VARCHAR(128) | 受影响组件 |
| fixed_version | VARCHAR(64) NULL | 修复版本 |
| status | VARCHAR(16) DEFAULT 'open' | open/mitigating/fixed/accepted/closed |
| due_date | DATE NULL | 整改截止 |
| ticket_id | VARCHAR(64) NULL | iTop 单号 |
| handled_by / handled_at | — | 处置信息 |
| evidence | VARCHAR(512) | 处置证据 |
| deleted | TINYINT DEFAULT 0 | 逻辑删除 |

唯一键：`uk_vuln(scan_id, cve_id, component(64), component_version(64))`；索引：`idx_sev_status(severity, status)`、`idx_due(due_date)`。

**tech_license_rule（许可证策略）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| license_code | VARCHAR(64) PK | SPDX 标识 |
| transmission_type | VARCHAR(16) | strong/weak/none |
| policy | VARCHAR(16) NOT NULL | allow/review/deny |
| risk_level | TINYINT | 1 高 / 2 中 / 3 低 |
| note | VARCHAR(255) | 说明 |

**tech_debt（技术债务）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id / debt_no | — | 主键与单号 |
| asset_id | BIGINT NOT NULL | 关联资产 |
| level | VARCHAR(8) NOT NULL | high/medium/low |
| description | VARCHAR(512) NOT NULL | 债务描述 |
| remediation | VARCHAR(512) | 整改计划 |
| owner | VARCHAR(64) | 责任人 |
| due_date | DATE | 截止日期 |
| status | VARCHAR(16) DEFAULT 'open' | open/in_progress/done/accepted |
| accepted_by / create_time / update_time | — | 审计字段 |
| deleted | TINYINT DEFAULT 0 | 逻辑删除 |

**tech_xinchuang（信创适配矩阵）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| asset_id | BIGINT NOT NULL | 资产 |
| cpu_arch | VARCHAR(16) NOT NULL | x86/arm/loongarch/sw |
| os | VARCHAR(32) NOT NULL | 国产操作系统标识 |
| crypto | VARCHAR(16) NOT NULL | gm/standard |
| status | VARCHAR(16) NOT NULL | adapted/partial/not_adapted/unknown |
| evidence_checksum | CHAR(64) NULL | 适配报告 sha256 |
| report_ref | VARCHAR(255) NULL | 报告编号/内网路径 |
| verified_by / verified_at | — | 验证信息 |
| deleted | TINYINT DEFAULT 0 | 逻辑删除 |

唯一键：`uk_xc(asset_id, cpu_arch, os)`。

**tech_exception（风险接受与例外）**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | BIGINT PK AI | 主键 |
| exception_no | VARCHAR(64) NOT NULL | 例外单号 |
| scope_type | VARCHAR(24) NOT NULL | asset/version/baseline/vulnerability/license |
| scope_ref | VARCHAR(128) NOT NULL | 作用对象 |
| reason | VARCHAR(512) NOT NULL | 理由 |
| risk_level | TINYINT NOT NULL | 风险等级 |
| approver | VARCHAR(64) NOT NULL | 审批人 |
| approved_at | DATETIME | 审批时间 |
| expire_at | DATETIME NOT NULL | 到期时间，过期自动失效 |
| status | VARCHAR(16) DEFAULT 'active' | active/expired/revoked |
| deleted | TINYINT DEFAULT 0 | 逻辑删除 |

### 3.3 技术依赖拓扑

不新建拓扑表。技术依赖写入 `dg_lineage`：

- 上游：`component`（资产版本节点，`upstream_id = tech_asset_version.id`）
- 下游：`component`（被依赖方）
- `job_type = 'tech-dependency'`

节点类型从 11 类扩展为 12 类，需同步：
1. `server/governance/engines/lineage.js` 的 `NODE_TYPES`、`NODE_DEFINITIONS`、`SEARCH_NODE_TYPES`；
2. `server/algo/engines/lineage.js` 的 `NODE_TABLES`（新增 `component → tech_asset_version`），否则 C9 不覆盖新类型；
3. `scripts/verify-deploy.ps1` 的节点类型断言与映射断言。

### 3.4 数据字典与口径

| 口径 | 规定 |
| --- | --- |
| 时间 | 统一 `Asia/Shanghai`，`YYYY-MM-DD HH:mm:ss` |
| 版本 | 语义化版本，禁止“latest”入库 |
| 摘要 | 统一小写 sha256；镜像 digest 保留 `sha256:` 前缀 |
| 软删除 | 全部主表 `deleted=0` 过滤，禁止物理删除审计对象 |
| 空值 | 未采集/未扫描一律 `NULL` 并判 `insufficient`，禁止填默认值 |
| 分页 | 默认 20，最大 100 |

---

## 4 技术资产与扫描结果契约

### 4.1 资产登记契约

提交 `POST /api/tech/v1/assets` 必填：`assetCode`、`assetName`、`category`、`providerType`、`criticality`、`owner`；选填：`subType`、`licenseCode`、`currentVersion`、`xinchuangFlag`、`dgAssetId`、`opsDeviceId`、`description`。

校验：
1. `assetCode` 唯一，冲突返回 409；
2. `category`/`providerType`/`criticality` 枚举校验；
3. `licenseCode` 必须存在于 `tech_license_rule`，未知许可证判 `insufficient` 并提示补录；
4. `dgAssetId` 必须指向未删除的 `dg_asset`，`opsDeviceId` 必须指向未删除的 `ops_device`。

### 4.2 扫描结果导入契约

`POST /api/tech/v1/scans/import`，请求体：

```json
{
  "scanNo": "SCAN-20261210-001",
  "targetType": "image",
  "targetRef": "3d-datacenter:local",
  "targetDigest": "sha256:...",
  "scanner": "trivy",
  "scannerVersion": "0.50.1",
  "ruleVersion": "2026-12-01",
  "scanTime": "2026-12-10 08:00:00",
  "evidenceSha256": "…64 位…",
  "sbom": { "components": [] },
  "licenses": [{ "license": "GPL-3.0", "component": "x" }],
  "cves": [{ "cveId": "CVE-2026-0001", "severity": "high", "component": "x", "componentVersion": "1.0", "fixedVersion": "1.0.1" }]
}
```

校验与处置：
1. `evidenceSha256` 必须为 64 位十六进制，否则 400；
2. `sbom`/`licenses`/`cves` 序列化后单段 ≤ `TECH_SCAN_MAX_BYTES`，超限拒绝并提示拆分；
3. `scanTime` 晚于当前时间或早于 365 天判非法；
4. 同一 `targetDigest + scanner + scanTime` 重复导入返回 409；
5. 导入成功后按 `tech_license_rule` 生成许可证风险，按严重级别生成漏洞行；
6. 全流程写审计（`resource=tech-scans`）。

### 4.3 制品证据契约

- 镜像：`image_digest` 必填；
- 包/Helm/SDK：`sha256` 必填；
- SBOM：与制品摘要绑定（`sbom_checksum`），不一致判 T4 失败；
- 签名：`signature_status` 仅允许 `unsigned/signed/verified`，`verified` 需附证据。

---

## 5 门禁、基线与变更

### 5.1 准入自动预检（tech_gate_rule）

初始规则集（`027_tech_gate_rules.sql` 种子）：

| 规则码 | 维度 | 字段 | 比较 | 阈值 | 必需 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| SEC-001 | security | cve_critical_open | eq | 0 | 是 | 否则 blocked |
| SEC-002 | security | cve_high_open | eq | 0 | 是 | 否则 blocked |
| SEC-003 | security | scan_age_days | lte | 90 | 是 | 超期 insufficient |
| LIC-001 | license | license_policy | ne | deny | 是 | deny → blocked |
| LIC-002 | license | license_policy | eq | allow | 否 | review → 需例外 |
| XC-001 | 信创 | xinchuang_status | in | adapted,partial | 否 | 缺失 insufficient |
| OPS-001 | 可运维性 | eol_date | gt | today | 是 | EOL → blocked |
| CMP-001 | 合规 | sbom_present | exists | true | 是 | 缺失 insufficient |
| CMP-002 | 合规 | artifact_checksum | exists | true | 是 | 缺失 insufficient |

预检结论：
- 任一必需规则为 `blocked` → `blocked`；
- 无阻断但存在必需规则证据缺失 → `insufficient`；
- 全部满足 → `pass`。

### 5.2 人工评分

维度与权重（可配置）：功能适配 25、可运维性 15、安全 20、合规 15、信创 15、成本 10。总分 <70 不得通过；评分必须记录评审人与理由。

### 5.3 基线规则

1. 生产基线必须来自已审批变更（`tech_change.approval_status=approved` 且 `itop_ticket_id` 非空）；
2. 高危未闭环、许可证 deny、EOL 版本不得进入任何强制基线；
3. 例外通过 `tech_exception` 生效，到期自动失效并触发复检；
4. 同一 `(environment, asset_id)` 仅一条基线，更新即覆盖当前态，历史由变更单与审计追溯。

### 5.4 变更规则

| 风险 | 判定 | 要求 |
| --- | --- | --- |
| 高 | 核心资产（criticality=1）或跨环境 | 双人复核 + 回滚预案 + iTop 变更单 |
| 中 | 重要资产或版本跨度 ≥2 | 单人复核 + 回滚预案 |
| 低 | 一般资产小版本 | 单人复核，可简化回滚说明 |

影响面来自 `dg_lineage` 的 `component` 上下游，输出受影响资产清单与依赖层级。

---

## 6 功能设计

### 6.1 技术资产台账

- 列表：编码、名称、分类、提供者、当前版本、关键度、状态、责任人、信创标记、风险等级；
- 详情：版本列表、制品与摘要、依赖拓扑、扫描与漏洞、信创证据、技术债务、审计记录；
- 操作：登记、编辑、状态流转（draft → approved → in_use → deprecated → retired）、映射 `dg_asset`/`ops_device`；
- 导入：支持 CSV 批量登记与基线清单导入，逐行校验并返回失败明细。

### 6.2 技术准入与选型

- 申报 → 自动预检 → 人工评分 → 审批（iTop 建单）→ 结论归档；
- 驳回必须填写理由；通过后自动创建/更新 `tech_asset` 草稿；
- 选型对比库：按 `sub_type` 汇总同类别资产与许可证、风险、信创状态，供评审参考。

### 6.3 版本、变更与部署

- 环境基线矩阵（prod/staging/test × 资产）；
- 变更申请 → 影响面计算 → 回滚预案校验 → 审批 → 执行 → 基线更新；
- 制品治理：登记 `sha256`/`image_digest`，未登记制品禁止纳入基线；
- 变更审计：人、时间、内容、审批、执行结果。

### 6.4 供应链、许可证与漏洞

- 扫描批次列表与详情（SBOM、许可证、CVE）；
- 漏洞处置状态机：open → mitigating → fixed → closed，或 accepted（需例外）；
- 许可证策略维护：allow/review/deny 与传染型标记；
- 处置闭环：建 iTop 单、记录证据、复测通过后关闭；
- 报表：按严重级别、组件、责任人、超期维度统计。

### 6.5 架构规范与技术债务

- 规范库：规范编号、版本、适用范围、生效日期、附件校验和；
- 架构基线：结构化组件清单（资产 + 版本 + 环境），与在册数据比对输出偏离项；
- 技术债务：登记、分级、整改计划、责任人、截止日期、状态流转。

### 6.6 信创适配

- 适配矩阵：资产 × CPU 架构 × 操作系统 × 国密；
- 证据：报告编号 + `sha256`，缺失显示 `insufficient`；
- 替代方案：为非信创/停服组件登记国产化替代目标。

### 6.7 看板与报表

- 技术资产总览、分类分布、关键度分布；
- 待评审准入、阻断项、高危漏洞、许可证风险、超期整改；
- 基线覆盖率、变更风险统计、信创适配进度；
- 月度快照导出（CSV/HTML），人工复核后发布。

### 6.8 权限与审计

| 角色 | 权限 |
| --- | --- |
| admin | tech:read/write/execute/export |
| engineer | tech:read/write/execute |
| operator | tech:read/execute（变更执行） |
| viewer | tech:read |

审计：全部写操作记录 `operator/role/action/resource/method/path/result/cost/requestId`，支持按对象、人、时间、结果检索与 CSV 导出（需 `tech:export`）。

---

## 7 非功能与安全

| 项 | 要求 |
| --- | --- |
| 性能 | 30 天窗口列表/看板 P95 <300ms；扫描详情按需加载 |
| 容量 | 单批扫描 ≤5MB；单条 JSON ≤64KB；导出 ≤20000 行 |
| 安全 | 禁止公网地址；导入文件校验和；上传路径仅内网引用 |
| 幂等 | 资产编码、版本、扫描批次、漏洞四元组唯一；重复导入返回 409 |
| 并发 | 基线更新与变更执行使用事务 + 行锁，冲突返回 409 |
| 可用性 | `TECH_ENABLED=false` 一键回退，不影响既有模块 |
| 保留 | 审计与台账永久保留；软删除不可物理清除 |

---

## 8 接口设计

统一约定：`asyncHandler` + `requireOpsPerm`；成功 `success(res, data, req)`；错误 `new OpsError('OPS-xxxx', msg, status)`，由错误处理器改写为 `TECH-xxxx`。

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/health`、`/healthz` | 无 | 健康检查与迁移状态 |
| GET | `/overview` | tech:read | 看板聚合（15s 缓存） |
| GET | `/assets` | tech:read | 分页检索 |
| POST | `/assets` | tech:write | 登记资产 |
| GET | `/assets/:code` | tech:read | 详情（版本/制品/依赖/风险） |
| PUT | `/assets/:code` | tech:write | 编辑 |
| POST | `/assets/:code/status` | tech:write | 生命周期流转 |
| GET | `/assets/:code/versions` | tech:read | 版本列表 |
| POST | `/assets/:code/versions` | tech:write | 登记版本 |
| POST | `/versions/:id/verify` | tech:write | 版本校验 |
| GET | `/assets/:code/dependencies` | tech:read | 依赖拓扑（读 `dg_lineage`） |
| POST | `/assets/:code/dependencies/report` | tech:write | 上报依赖边 |
| GET | `/admissions` | tech:read | 准入列表 |
| POST | `/admissions` | tech:write | 提交申报（含预检） |
| POST | `/admissions/:no/review` | tech:execute | 审批（通过/驳回） |
| GET | `/gate-rules` | tech:read | 规则列表 |
| PUT | `/gate-rules/:code` | tech:write | 维护规则 |
| GET | `/baselines/matrix` | tech:read | 环境基线矩阵 |
| POST | `/baselines` | tech:execute | 基线纳管（校验变更单） |
| GET | `/changes` | tech:read | 变更列表 |
| POST | `/changes` | tech:write | 创建变更（影响面+回滚） |
| POST | `/changes/:no/approve` | tech:execute | 审批（iTop 建单） |
| POST | `/changes/:no/execute` | tech:execute | 执行并更新基线 |
| POST | `/scans/import` | tech:write | 导入扫描结果 |
| GET | `/scans`、`/scans/:no` | tech:read | 批次列表/详情 |
| GET | `/vulnerabilities` | tech:read | 漏洞列表 |
| POST | `/vulnerabilities/:id/handle` | tech:execute | 处置（建单/关闭/接受） |
| GET | `/licenses/rules` | tech:read | 许可证策略 |
| PUT | `/licenses/rules/:code` | tech:write | 维护策略 |
| GET | `/debts`、`POST /debts`、`PUT /debts/:id` | read/write | 技术债务 |
| GET | `/xinchuang`、`POST /xinchuang` | read/write | 信创矩阵 |
| GET | `/exceptions`、`POST /exceptions`、`POST /exceptions/:no/revoke` | read/execute | 例外管理 |
| GET | `/consistency/check` | tech:read | T1–T10 机检 |
| GET | `/audit/events` | tech:read | 审计检索（`resource LIKE 'tech%'`） |
| GET | `/audit/export` | tech:export | 流式 CSV（BOM） |
| GET | `/export?type=assets|vulnerabilities|changes` | tech:export | 业务导出 |

错误码约定：`TECH-4001` 参数非法、`TECH-4040` 对象不存在、`TECH-4090` 状态冲突、`TECH-4091` 唯一键冲突、`TECH-4092` 门禁阻断、`TECH-4093` 证据不足、`TECH-5001` 内部错误。

---

## 9 前端页面与交互

### 9.1 页面清单

| 路由 | 页面 | 核心区域 |
| --- | --- | --- |
| `/tech/overview` | 技术治理看板 | 资产/风险/债务/信创四组指标、待办列表、一致性入口 |
| `/tech/asset` | 技术资产台账 | 列表 + 详情抽屉（版本、制品、依赖、扫描、信创、债务） |
| `/tech/admission` | 技术准入 | 申报表单、预检结果、评分卡、审批记录 |
| `/tech/baseline` | 基线与变更 | 环境矩阵、变更单、影响面、回滚预案 |
| `/tech/supply-chain` | 供应链风险 | 扫描批次、SBOM 摘要、许可证、CVE 闭环 |
| `/tech/xinchuang` | 信创与债务 | 适配矩阵 Tab、技术债务 Tab |
| `/tech/audit` | 审计与回溯 | 时间线、多条件检索、分页、CSV 导出 |

### 9.2 交互约束

1. 空数据一律显示“暂无数据/样本不足”，禁止用 0 冒充达标；
2. 机检失败项必须高亮并可展开“证据 + 修复建议”，禁止只显示红叉；
3. 所有列表切页即刷新，不缓存本地副本；看板允许 15s 服务端缓存并显示 `computedAt`；
4. 阻断类提示必须给出“触发规则码 + 实际值 + 阈值 + 下一步操作”；
5. antd 组件逐个 import，禁止动态拼接；不使用 `Segmented` 传 ReactNode。

### 9.3 菜单与开关

- 一级菜单「技术治理」，子菜单 7 项；
- `TECH_ENABLED=false` 时后端不挂载，前端探测 `/api/tech/v1/health` 失败后菜单显示“技术治理（未启用）”，与算法治理一致；
- 权限不足的菜单项与按钮按 `access.canTech*` 隐藏/禁用。

---

## 10 阶段实施与验收

### 10.0 实施总则

**划分原则**：T0 骨架 → T1 台账 → T2 准入 → T3 供应链 → T4 变更与收尾。每个阶段结束都必须产出一个“**可登录、可点击、可验收**”的增量版本，禁止出现只能读代码、不能操作的空阶段。

**每阶段固定五件套**：

| 交付面 | 必须内容 | 完成标志 |
| --- | --- | --- |
| 数据开发 | 迁移脚本、种子、模板、清理与校验 SQL | 迁移可重复执行；空库与存量库均可启动 |
| 功能开发 | 模块、引擎、接口、权限、审计、错误码 | 接口有成功/失败用例；写操作全部留痕 |
| UI 开发 | 页面、组件、服务、菜单、空态、加载、错误态 | 登录后可独立完成本阶段全部主流程 |
| 全面测试 | 单元、接口场景、权限、回归、性能 | `test:tech` 与阶段清单全绿 |
| 部署验收 | 镜像/容器更新、6 步登录验收、验收记录 | 记录归档，问题闭环 |

**统一环境**：
- 账号：admin / engineer / operator / viewer，密码 `ant.design`；身份头 `X-DG-User`、`X-DG-Role`；
- 数据：复用 `itop_ops`；测试数据统一 `DEMO-TECH-` 前缀，禁止用演示数据判定达标；
- 时间：`Asia/Shanghai`，格式 `YYYY-MM-DD HH:mm:ss`；
- 浏览器：Chrome，地址 `http://localhost:8000`。

**统一门禁命令**：

```bash
npm run test:tech                 # 技术治理单元测试（全部阶段）
npx vitest run server/__tests__/tech.t0.test.js   # 单阶段
npm run test:algo                 # 防回归：component 节点影响算法 C9
npx tsc --noEmit
powershell -ExecutionPolicy Bypass -File scripts/verify-deploy.ps1
npm run check:deliver
```

**部署方式**：前端 `npm run build` → 替换容器 `dist`；后端按文件 `docker cp` 到 `/app/server/...`；`docker restart 3d-datacenter`；每阶段收尾重建镜像并复跑离线产物校验。

**阶段回退**：`TECH_ENABLED=false` 重启即摘除路由，菜单显示“技术治理（未启用）”，不影响数据治理、智慧运维、电源、算法治理四个既有模块。

**测试数据清理**：统一由 `scripts/tech-scenarios.mjs --clean` 按子表顺序清理（例外 → 漏洞 → 扫描 → 变更 → 基线 → 准入 → 信创 → 债务 → 制品 → 版本 → 资产），禁止手工物理删除审计对象。

**阶段验收记录模板**：

| 阶段 | 提交 | 接口通过/失败 | 浏览器 6 步 | 回归 | 门禁 | 结论 | 遗留问题 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T0 |  |  |  |  |  |  |  |

---

### 10.1 T0 基础骨架（可登录的空壳）

**目标**：模块可挂载、可登录、可点开、可机检；不承载业务数据，但所有页面与机检入口真实存在。

#### 数据开发

| 项 | 内容 |
| --- | --- |
| `server/ops/sql/026_tech_governance.sql` | 13 张 `tech_*` 表、唯一键、基础索引、字段注释；不插入业务数据 |
| `server/governance/sql/015_seed_tech_permission.sql` | 注册 `tech:read/write/execute/export`；admin 全部、engineer read/write/execute、operator read/execute、viewer read |
| `server/tech/index.js` | `MIGRATION_SCRIPTS=['026_tech_governance']`，健康检查返回 applied/missing |
| 校验 SQL | `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name LIKE 'tech\_%'` 期望 13 |

#### 功能开发

| 文件 | 内容 |
| --- | --- |
| `server/tech/index.js` | Router 汇总、`/health`、鉴权、审计中间件、404、错误处理 |
| `server/tech/config.js` / `db.js` | `TECH_ENABLED` 等开关；连接池与 `itop_dg` schema |
| `modules/overview.js` | 真实计数（0 也返回），前端显示空态 |
| `modules/consistency.js` + `engines/consistency.js` | T1–T10 固定返回 `not_ready`，附 `phase` 与说明 |
| `modules/audit.js` | 审计检索（字段白名单）+ CSV 导出（BOM、转义），过滤 `resource LIKE 'tech%'` |
| `engines/state-machine.js` | 资产、变更、漏洞状态流转白名单与非法流转报错 |
| `server/create-app.js` | 挂载 `/api/tech/v1`，受 `TECH_ENABLED` 控制 |
| `server/ops/middleware/auth.js` | 错误码域前缀增加 `TECH` |

#### UI 开发

| 项 | 内容 |
| --- | --- |
| 路由 | `/tech/overview`、`/asset`、`/admission`、`/baseline`、`/supply-chain`、`/xinchuang`、`/audit` 共 7 条，一级菜单「技术治理」 |
| 服务 | `services/tech/{client,types,overview,consistency,audit}.ts` |
| 页面骨架 | 7 页统一 `PageContainer` + 空态组件 + 加载态 + 失败重试 |
| 看板 | 四组指标卡显示“暂无数据”，不显示 0 达标 |
| 机检卡片 | 10 项 `未就绪`，可展开“计划阶段” |
| 权限 | `access.ts` 增加 `canTechRead/Write/Execute/Export` |
| 开关 | `app.tsx` 探测 `/api/tech/v1/health`，失败时菜单显示“技术治理（未启用）” |

#### 全面测试

- 单测 `server/__tests__/tech.t0.test.js`：状态机非法流转、权限映射、空库机检 10 项 `not_ready`、CSV 转义与 BOM、时间格式；
- 接口：health 200、未登录 401、viewer 写接口 403、`TECH_ENABLED=false` 全部 404；
- 回归：governance / ops / power / algo 四个 overview 均 200；
- `tsc`、`biome`、`check:deliver`。

#### 登录验收（6 步）

1. admin 登录 → 一级菜单出现「技术治理」及 7 个子项；
2. 打开看板 → 四组指标显示“暂无数据”，无伪造 0 达标；
3. 打开资产台账 → 空表 + “登记资产”按钮，弹窗可打开；
4. 机检卡片 → 10 项全部“未就绪”，可展开阶段说明；
5. viewer 登录 → 写按钮不可见；直接 `POST /api/tech/v1/assets` 返回 403；
6. `.env` 设 `TECH_ENABLED=false` 重启 → 菜单提示未启用、接口 404；恢复后重新可用。

#### 出口条件

1. 迁移脚本在空库与现有库均可执行，重复执行无副作用；
2. 健康检查返回 `026` 的 applied/missing 状态；
3. 空库机检全部 `not_ready`，不得出现 `pass`；
4. 阶段 6 步验收全通过并归档记录；
5. `npm run test:tech`、`check:deliver` 通过。

---

### 10.2 T1 台账、版本与依赖（可登录的台账闭环）

**目标**：完成“资产 → 版本 → 制品 → 依赖”登记闭环，资产详情可反查映射、依赖与审计。

#### 数据开发

| 项 | 内容 |
| --- | --- |
| `server/ops/sql/029_tech_seed_assets.sql` | 仅提供 CSV 导入模板与 3 条 `DEMO-TECH-` 示例（覆盖交付资产、平台组件、基础软件），不预置“达标”数据 |
| 依赖拓扑 | 不回填 SQL，由接口写入 `dg_lineage`，`job_type='tech-dependency'`，保证幂等 |
| 清理 | `scripts/tech-scenarios.mjs --clean` 按子表顺序清理 |
| 校验 SQL | 资产/版本/制品计数、`dg_asset_id`/`ops_device_id` 映射一致性 |

#### 功能开发

| 接口 | 行为 |
| --- | --- |
| `GET/POST /assets`、`PUT /assets/:code` | 登记、编辑、分页检索；编码唯一冲突 409 |
| `POST /assets/:code/status` | 生命周期流转，非法流转 409 |
| `GET/POST /assets/:code/versions`、`POST /versions/:id/verify` | 版本不可变，重复版本 409，校验人与时间留痕 |
| `POST /assets/:code/dependencies/report`、`GET .../dependencies` | 依赖边幂等写入 `dg_lineage`，读取上下游 |
| `POST /assets/import` | CSV 批量导入，逐行返回失败原因 |

实现要点：
- `engines/dependency.js`：`ensureNodeType('component')` 校验、跨库 schema、collation 处理；
- 映射校验：`dg_asset_id`、`ops_device_id` 必须存在且未删除；
- 写操作全部记录 `resource=tech-assets`。

#### UI 开发

- 资产列表：关键字、分类、状态、关键度筛选，服务端分页排序；
- 登记/编辑弹窗：必填校验、编码重复提示、许可证选择；
- 详情抽屉三 Tab：版本与制品、依赖拓扑（上下游 + 层级）、风险与审计；
- CSV 导入向导：模板下载、逐行错误、结果汇总；
- 统一空态、加载、失败重试。

#### 全面测试

- 单测：编码冲突、版本重复、摘要缺失、映射无效、依赖幂等、孤儿边检出；
- 场景脚本：登记 5 类资产 → 版本 → 制品 → 依赖 → 查询；
- 浏览器 U-03；回归：算法 C9 在新增 `component` 映射后仍 pass；
- 性能：1000 条资产列表 P95 <300ms。

#### 登录验收（6 步）

1. engineer 登录 → 登记 `DEMO-TECH-IMG-001`（交付资产，1.0.0，sha256）→ 列表可见；
2. 打开详情 → 新增版本 1.1.0 与制品，版本按时间倒序；
3. 依赖上报 → 拓扑显示上下游节点与层级；
4. 重复登记同一 `asset_code` → 409 且提示明确；
5. viewer 登录 → 登记/编辑按钮不可见，接口 403；
6. 算法治理资产详情跳转正常，C9 仍 10/10。

#### 出口条件

1. 存量组件登记覆盖率 100%（以镜像与部署清单为基准）；
2. 每个资产可看到版本、制品摘要、依赖与审计；
3. T1/T2/T8 通过；
4. 浏览器 U-03 通过；
5. `test:tech` 与 `test:algo` 全绿。

---

### 10.3 T2 准入与审批（可登录的准入闭环）

**目标**：申报 → 自动预检 → 人工评分 → 审批 → 生成资产草稿全链路可操作、可留痕。

#### 数据开发

| 项 | 内容 |
| --- | --- |
| `server/ops/sql/027_tech_gate_rules.sql` | 9 条初始规则（SEC/LIC/XC/OPS/CMP），含字段、比较符、阈值、必需、权重 |
| `server/ops/sql/028_tech_license_rules.sql` | 约 12 条 SPDX 策略（allow/review/deny、传染型标记） |
| 校验 SQL | 启用规则数 = 9；`deny` 许可证存在 |
| 清理 | 准入申请按 `DEMO-TECH-` 前缀清理 |

#### 功能开发

| 接口 | 行为 |
| --- | --- |
| `POST /admissions` | 申报并执行预检，返回 `pass/blocked/insufficient` 与逐条规则明细 |
| `GET /admissions`、`GET /admissions/:no` | 列表与详情（预检、评分、审批记录） |
| `POST /admissions/:no/review` | 通过/驳回；驳回必填理由；通过后生成资产草稿 |
| `GET/PUT /gate-rules` | 规则查看与维护 |

实现要点：`engines/gate.js` 只消费规则表，不在代码写死阈值；`engines/ticket.js` 建 iTop 单，未配置时降级为审计并标注 `not_configured`；禁止申报人自审（同一 `operator` 返回 403/409）。

#### UI 开发

- 申报分步表单：基本信息 → 证据与扫描 → 评分 → 提交；
- 预检结果表：规则码、实际值、阈值、结论、修复建议；
- 评分卡：6 维权重、加权总分、评审意见（<70 分禁用“通过”）；
- 审批抽屉：通过/驳回、理由、iTop 单号；
- 列表筛选：结论、时间、申报人。

#### 全面测试

- 单测：9 条规则逐条命中/不命中；`blocked/insufficient/pass` 三结论矩阵；自我审批拒绝；权重计算；
- 接口：重复申报、驳回无理由、权限不足、iTop 未配置降级；
- 浏览器 U-06/U-07；
- 回归：资产台账与依赖接口不受影响。

#### 登录验收（6 步）

1. engineer 提交含 `deny` 许可证组件的申报 → 结果 `blocked`，展示 `LIC-001` 与建议；
2. 同一申报缺 SBOM → `insufficient`，无法提交审批；
3. 改为 `allow` 组件并补证据 → `pass`；
4. 填写 6 维评分（总分 72）→ 提交审批；
5. admin 审批通过 → 生成资产草稿，iTop 单号或降级标记写入详情；
6. engineer 尝试审批自己提交的单 → 被拒绝并留痕。

#### 出口条件

1. 三条阻断路径（deny、EOL、高危未闭环）均返回 `blocked` 且附规则码；
2. 证据缺失一律 `insufficient`，不得通过；
3. 审批结论、评分、工单、审计四类记录完整；
4. U-06/U-07 通过；`test:tech` 全绿。

---

### 10.4 T3 供应链闭环（可登录的风险闭环）

**目标**：扫描结果导入 → 漏洞/许可证分级 → 处置闭环 → 基线纳管硬阻断，全部可在页面完成。

#### 数据开发

| 项 | 内容 |
| --- | --- |
| 扫描样例 | `testdata/tech/scan-ok.json`、`scan-bad-checksum.json`、`scan-oversize.json`、`scan-duplicate.json` |
| 漏洞样例 | 覆盖 critical/high/medium/low 与已修复版本 |
| 例外样例 | 许可证 review 的例外申请 |
| 校验 SQL | 扫描批次、漏洞按严重级别计数；`evidence_checksum` 非空 |
| 清理 | 例外 → 漏洞 → 扫描 顺序清理 |

#### 功能开发

| 接口 | 行为 |
| --- | --- |
| `POST /scans/import` | 校验 sha256、JSON 体积、扫描时间、重复批次；落库并生成漏洞与许可证风险 |
| `GET /scans`、`GET /scans/:no` | 批次列表与详情（SBOM 摘要、许可证、CVE） |
| `GET /vulnerabilities`、`POST /vulnerabilities/:id/handle` | 处置状态机：mitigating/fixed/accepted/closed；关闭必须有证据与工单号 |
| `GET/PUT /licenses/rules` | 许可证策略维护 |
| `GET/POST /exceptions`、`POST /exceptions/:no/revoke` | 例外申请、审批、撤销，`expire_at` 必填 |
| `POST /baselines`（最小版） | 基线纳管预检 + 写入；硬阻断高危未闭环、deny 许可证、EOL、缺制品摘要 |

实现要点：`engines/sbom.js` 负责导入校验与体积控制；`engines/risk.js` 做严重级别与许可证映射；硬阻断返回 `TECH-4092`，证据不足返回 `TECH-4093`。

#### UI 开发

- 供应链页三 Tab：扫描批次、漏洞列表、许可证策略；
- 导入弹窗：文件选择/粘贴 JSON、模板下载、校验结果与失败原因；
- 漏洞处置抽屉：状态流转、建单、证据、关闭校验；
- 例外申请与到期倒计时；
- 资产详情新增“扫描与漏洞”区域（与 T1 详情联动）。

#### 全面测试

- 单测：4 类导入失败、重复批次 409、严重级别映射、关闭缺证据拒绝、例外过期失效；
- 接口：基线纳管硬阻断矩阵（高危/deny/EOL/缺摘要）；
- 浏览器 U-04/U-05；
- 机检 T4/T5/T6；回归：准入与台账接口不受影响。

#### 登录验收（6 步）

1. engineer 导入合法扫描批次 → 批次详情可见 SBOM 与 CVE；
2. 导入损坏 `evidenceChecksum` → 400 且错误明确；
3. 资产含高危未闭环漏洞 → 纳管生产基线 `blocked`，展示规则与处置入口；
4. 提交例外申请（到期 7 天）→ admin 审批通过 → 纳管成功；
5. 处置漏洞（建单 + 证据 + 关闭）→ 再次纳管成功；
6. viewer 打开供应链页只读，导入按钮不可见。

#### 出口条件

1. 损坏校验和、超限、重复导入全部被拒绝且留痕；
2. 高危未闭环版本无法进入生产基线；
3. 漏洞关闭必须带证据与工单号；
4. T4/T5/T6 通过，U-04/U-05 通过。

---

### 10.5 T4 变更、看板与收尾（可登录的全量版本）

**目标**：完成基线矩阵、变更影响与执行、治理看板、审计导出、T1–T10 全量与离线交付自检。

#### 数据开发

| 项 | 内容 |
| --- | --- |
| `server/ops/sql/030_tech_index.sql` | 查询索引与只读视图（如 `v_tech_asset_current`、`v_tech_vuln_open`） |
| 演示数据 | 1 条完整变更单（`DEMO-TECH-CHG-001`），可清理 |
| 校验 SQL | 视图列名完整；基线唯一性；索引命中 |
| 清理 | 变更 → 基线 → 资产顺序清理 |

#### 功能开发

| 接口 | 行为 |
| --- | --- |
| `GET /baselines/matrix` | 环境 × 资产矩阵，标出偏离 |
| `POST /changes` | 创建变更：影响面（`dg_lineage`）、回滚预案校验、风险分级 |
| `POST /changes/:no/approve` | 审批并建 iTop 单，回写单号 |
| `POST /changes/:no/execute` | 事务内更新基线与资产版本，失败回滚 |
| `GET /overview` | 资产/风险/债务/信创/待办聚合，15s 缓存 |
| `GET /export` | 资产/漏洞/变更 CSV 导出（BOM、转义、上限） |
| `GET /consistency/check` | T1–T10 全量实现 |
| 调度 | 每日基线偏离、漏洞到期、例外过期三类任务，复用租约锁 |

#### UI 开发

- 基线矩阵：环境切换、偏离高亮、点击进入资产详情；
- 变更单：创建表单（影响面自动带出、回滚预案必填）、审批、执行结果与回滚入口；
- 看板：四组指标 + 待办列表 + 机检入口；
- 审计页：时间线、多条件检索、分页、CSV 导出（`tech:export`）；
- 导出按钮按权限显示，空态与失败提示统一。

#### 全面测试

- 单测：高风险缺回滚拒绝、审批状态机、执行事务、基线唯一、T1–T10 注入式失败与恢复；
- 接口：导出权限、CSV 中文与转义、30 天窗口性能；
- 浏览器 U-08～U-12；
- 全量回归：`test:tech`、`test:algo`、四模块 overview、`verify-deploy.ps1`、`check:deliver`；
- 离线：`一键部署.cmd`/`制作离线包.cmd` 产物校验包含技术治理。

#### 登录验收（6 步）

1. engineer 创建核心资产高风险变更，缺回滚预案 → 拒绝；补全后创建成功；
2. admin 审批 → iTop 单号回写（未配置时显示降级标记）；
3. 执行变更 → 基线矩阵对应项更新，审计可见；
4. 手工把资产版本改成非基线版本 → 机检 T3 `fail`，展示证据与修复建议；
5. 修复后机检 10/10，通过数与失败数口径正确；
6. 审计页按操作人+今日检索，导出 CSV 中文/BOM 正常；viewer 导出 403。

#### 出口条件

1. 生产变更单关联率 100%，回滚预案完整率 100%；
2. 看板与列表 30 天窗口 P95 <300ms；
3. T1–T12 全 pass；`verify-deploy.ps1` 全绿；`check:deliver` 通过；
4. U-08～U-12 通过；
5. 离线镜像包含技术治理产物并通过脚本校验。

---

### 10.6 每阶段“登录验收”的统一方法

**部署步骤**（每阶段收尾固定执行）：

```bash
npm run test:tech
npm run build
docker cp dist 3d-datacenter:/app/dist_new
docker exec 3d-datacenter sh -c "rm -rf /app/dist && mv /app/dist_new /app/dist"
docker cp server/tech 3d-datacenter:/app/server/tech     # 按变更文件复制
docker restart 3d-datacenter
```

**通用 6 步检查**：

| 步骤 | 检查 | 通过标准 |
| --- | --- | --- |
| 1 登录与菜单 | 四个账号分别登录 | 菜单按权限显示，未启用时有提示 |
| 2 页面可达 | 本阶段新增/变更页面 | 无白屏、无 React 报错、加载态正常 |
| 3 主流程操作 | 完成本阶段核心动作 | 成功提示与数据落库一致 |
| 4 异常路径 | 权限不足、重复提交、证据缺失 | 返回明确错误码与中文提示 |
| 5 数据核对 | 列表/详情/机检与数据库一致 | 计数、状态、时间、责任人一致 |
| 6 回归 | 既有四模块与算法治理 | 页面正常，C1–C10 仍 10/10 |

**证据留存**：接口响应（含 `traceId`）、页面截图、审计记录截图、阶段记录表，统一放入 `testdata/tech/acceptance/tN/`。

**常见问题排查**：

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 页面白屏 | antd 组件未逐个 import | 检查控制台 React #321，补齐 import |
| 菜单无技术治理 | `TECH_ENABLED=false` 或未挂载 | 检查环境变量与 `create-app.js` |
| 接口 401/403 | 缺身份头或权限未授予 | 检查 `X-DG-User`/`X-DG-Role` 与 015 种子 |
| 机检全 not_ready | 迁移未执行 | 查看 `/health` 的 missing 列表 |
| 导入 400 | 校验和不符或 JSON 超限 | 核对 `evidenceSha256` 与体积 |
| 工单未创建 | iTop 未配置 | 查看审计中的 `not_configured` 标记 |

---

### 10.7 验收用例矩阵

| 编号 | 阶段 | 执行账号 | 场景 | 预期与证据 |
| --- | --- | --- | --- | --- |
| U-01 | T0 | admin | 空库打开台账/看板/机检 | 空态文案，机检 `not_ready`，不伪造达标 |
| U-02 | T0 | viewer | 调用写接口/导出 | 403，审计记录失败 |
| U-03 | T1 | engineer | 登记资产→版本→制品；重复编码 | 成功；重复 409 |
| U-04 | T3 | engineer | 导入合法/损坏校验和的扫描批次 | 成功/400 并留痕 |
| U-05 | T3 | engineer | 高危未闭环纳入生产基线 | `blocked`，提示规则码与处置入口 |
| U-06 | T2 | engineer | 许可证 deny 申报 | `blocked`；转例外需审批 |
| U-07 | T2/T4 | engineer | 核心资产高风险变更缺回滚预案 | 拒绝创建 |
| U-08 | T4 | admin | 变更审批→iTop 单号回写→执行→基线更新 | 全链路成功，审计完整 |
| U-09 | T4 | engineer | 手工改版本造成基线偏离 | T3 fail，展示证据与修复建议 |
| U-10 | T4 | engineer | 信创证据缺失 | T9 `insufficient` 文案 |
| U-11 | T1/T4 | engineer | 技术依赖边新增/伪造孤儿边 | T8 与算法 C9 均通过/失败可解释 |
| U-12 | T4 | admin/viewer | 审计检索与 CSV 导出；engineer 全流程；`TECH_ENABLED=false` | 全通过 |

---

### 10.8 量化验收指标与门禁

| 指标 | 目标 | 采集方式 |
| --- | --- | --- |
| 存量组件登记覆盖率 | 100% | 资产清单 diff |
| 生产基线覆盖率 | 100% | 基线矩阵统计 |
| 未审批升级数 | 0 | T3 |
| 高危/严重漏洞闭环率 | 100% | 漏洞状态统计 |
| 带病上线数 | 0 | T5 |
| 许可证黑名单命中 | 0 | T6 |
| 变更单关联率 | 100% | 变更统计 |
| 回滚预案完整率 | 100% | 变更校验 |
| 信创证据完整率 | 100% | T9 |
| 审计完整率 | 100% | T10 |
| 看板/列表 P95 | <300ms | 压测脚本 |

**阶段门禁表**：

| 阶段 | 单元测试 | 回归 | 浏览器 | 自检 | 交付门禁 |
| --- | --- | --- | --- | --- | --- |
| T0 | t0 全绿 | 四模块 overview | U-01/U-02 | health | `check:deliver` |
| T1 | t1 全绿 | 算法 C9 | U-03 | health | `check:deliver` |
| T2 | t2 全绿 | 台账/依赖 | U-06/U-07 | health | `check:deliver` |
| T3 | t3 全绿 | 准入/台账 | U-04/U-05 | health | `check:deliver` |
| T4 | t4 全绿 | 全模块 + C1–C10 | U-08～U-12 | `verify-deploy.ps1` | `check:deliver` + 离线校验 |

---

## 11 数据一致性机检 T1–T12

| 编号 | 检查项 | 证据口径 | 失败建议 |
| --- | --- | --- | --- |
| T1 | 技术资产引用的设备/数据资产存在且未删除 | `ops_device`、`dg_asset` 反查 | 修正映射或清理孤儿引用 |
| T2 | 同一环境同一资产仅一条生效基线 | `tech_baseline` 分组计数 | 合并重复基线并留变更单 |
| T3 | 生产在用版本均在基线内 | `tech_asset.current_version` 对比基线 | 补变更或回退版本 |
| T4 | 制品摘要与 SBOM 记录摘要一致 | `tech_artifact` vs `tech_scan.target_digest` | 重新导入匹配批次的 SBOM |
| T5 | 高危/严重漏洞未闭环的版本不在生产基线 | `tech_vulnerability` + 基线 | 处置漏洞或移出基线 |
| T6 | 许可证黑名单组件不在基线 | `tech_license_rule.policy=deny` | 替换组件或申请例外 |
| T7 | 生产变更均关联有效审批与工单号 | `tech_change` 状态与 `itop_ticket_id` | 补审批或回滚 |
| T8 | 技术依赖节点类型合法、孤儿边为 0 | `dg_lineage` component 边映射 `tech_asset_version` | 重新上报依赖或清理脏边 |
| T9 | 信创证据校验和完整 | `tech_xinchuang.evidence_checksum` | 补充报告并登记校验和 |
| T10 | 技术治理写操作审计完整率 100% | `ops_oper_log` 按 `resource=tech-*` 对齐业务记录 | 排查未走统一中间件的写接口 |
| T11 | 准入门禁启用规则数 = 9 条 | `tech_gate_rule.enabled=1` 计数 | 补 027 种子脚本后重启 |
| T12 | deny 许可证策略已存在 | `tech_license_rule.policy=deny` 计数 > 0 | 补 028 种子脚本后重启 |

> 说明：T11/T12 为 T4 阶段新增的种子完整性机检，用于离线交付自检阶段确认门禁规则与许可证黑名单种子已正确落库，避免环境因漏执行迁移而“静默放行”。

机检返回结构（与算法治理一致）：

```json
{
  "items": [
    {
      "code": "T3",
      "name": "生产在用版本均在基线内",
      "phase": "T4",
      "status": "fail",
      "failureCount": 2,
      "detail": "2 个生产资产版本偏离基线",
      "suggestion": "补提交变更单或回退至基线版本",
      "evidence": { "failureCount": 2 }
    }
  ],
  "summary": { "total": 12, "pass": 11, "fail": 1, "notReady": 0, "ok": false },
  "checkedAt": "2026-12-10 10:00:00"
}
```

---

## 12 文件级变更清单

### 12.1 后端

| 文件 | 动作 | 说明 | 阶段 |
| --- | --- | --- | --- |
| `server/tech/index.js` | 新增 | Router 汇总、健康检查、迁移状态 | T0 |
| `server/tech/config.js` | 新增 | 环境变量与开关 | T0 |
| `server/tech/db.js` | 新增 | 连接池与 schema 读取 | T0 |
| `server/tech/modules/overview.js` | 新增 | 看板聚合与缓存 | T4 |
| `server/tech/modules/assets.js` | 新增 | 资产/版本/制品/映射/导入 | T1 |
| `server/tech/modules/admissions.js` | 新增 | 申报、预检、评分、审批 | T2 |
| `server/tech/modules/baselines.js` | 新增 | 基线矩阵与纳管 | T4 |
| `server/tech/modules/changes.js` | 新增 | 变更单、影响面、执行 | T4 |
| `server/tech/modules/scans.js` | 新增 | 扫描导入与查询 | T3 |
| `server/tech/modules/vulnerabilities.js` | 新增 | 漏洞检索与处置 | T3 |
| `server/tech/modules/licenses.js` | 新增 | 许可证策略 | T2 |
| `server/tech/modules/debts.js` | 新增 | 技术债务 | T4 |
| `server/tech/modules/xinchuang.js` | 新增 | 信创矩阵 | T4 |
| `server/tech/modules/exceptions.js` | 新增 | 例外管理 | T3 |
| `server/tech/modules/consistency.js` | 新增 | T1–T10 接口 | T0/T4 |
| `server/tech/modules/audit.js` | 新增 | 审计检索与导出 | T0 |
| `server/tech/engines/state-machine.js` | 新增 | 生命周期/变更/漏洞状态机 | T0 |
| `server/tech/engines/gate.js` | 新增 | 规则计算与结论 | T2 |
| `server/tech/engines/sbom.js` | 新增 | 导入校验、体积/摘要校验 | T3 |
| `server/tech/engines/risk.js` | 新增 | 许可证/CVE 分级 | T3 |
| `server/tech/engines/consistency.js` | 新增 | T1–T10 实现 | T0/T4 |
| `server/tech/engines/ticket.js` | 新增 | iTop 建单与审计回写 | T2 |
| `server/tech/engines/dependency.js` | 新增 | 依赖边上报道 `dg_lineage` | T1 |
| `server/tech/engines/scheduler-tasks.js` | 新增 | 每日基线偏离/到期/例外过期 | T4 |
| `server/ops/sql/026_tech_governance.sql` | 新增 | 主体表与索引 | T0 |
| `server/ops/sql/027_tech_gate_rules.sql` | 新增 | 门禁规则种子 | T2 |
| `server/ops/sql/028_tech_license_rules.sql` | 新增 | 许可证策略种子 | T2 |
| `server/ops/sql/029_tech_seed_assets.sql` | 新增 | 存量资产清单导入模板与示例（可选） | T1 |
| `server/ops/sql/030_tech_index.sql` | 新增 | 查询索引与只读视图 | T4 |
| `server/governance/sql/015_seed_tech_permission.sql` | 新增 | `tech:*` 权限与角色授予 | T0 |
| `server/governance/engines/lineage.js` | 修改 | 节点类型 11→12，新增 component 定义 | T1 |
| `server/algo/engines/lineage.js` | 修改 | `NODE_TABLES` 增加 component 映射 | T1 |
| `server/create-app.js` | 修改 | 挂载 `/api/tech/v1`，受 `TECH_ENABLED` 控制 | T0 |
| `server/ops/engines/scheduler.js` | 修改 | 接入技术治理每日任务 | T4 |
| `server/ops/middleware/auth.js` | 修改 | 错误码域前缀增加 `TECH` | T0 |
| `scripts/verify-deploy.ps1` | 修改 | 节点类型 12、T1–T12、`-TechEnabled` | T4 |
| `scripts/tech-scenarios.mjs` | 新增 | 造数与场景验收脚本 | T1–T4 |
| `server/__tests__/tech.t0.test.js` | 新增 | 骨架/状态机/空态 | T0 |
| `server/__tests__/tech.t1.test.js` | 新增 | 台账/版本/映射/依赖 | T1 |
| `server/__tests__/tech.t2.test.js` | 新增 | 预检/评分/审批 | T2 |
| `server/__tests__/tech.t3.test.js` | 新增 | 导入/分级/阻断 | T3 |
| `server/__tests__/tech.t4.test.js` | 新增 | 基线/变更/机检 | T4 |
| `package.json` | 修改 | 新增 `test:tech` 脚本 | T0 |

### 12.2 前端

| 文件 | 动作 | 说明 | 阶段 |
| --- | --- | --- | --- |
| `config/routes.ts` | 修改 | 新增 `/tech/*` 7 条路由 | T0 |
| `src/services/tech/client.ts` | 新增 | 请求封装与身份头 | T0 |
| `src/services/tech/types.ts` | 新增 | 类型定义 | T0 |
| `src/services/tech/overview.ts` | 新增 | 看板接口 | T4 |
| `src/services/tech/assets.ts` | 新增 | 资产/版本/依赖 | T1 |
| `src/services/tech/admissions.ts` | 新增 | 准入接口 | T2 |
| `src/services/tech/baselines.ts` | 新增 | 基线/变更 | T4 |
| `src/services/tech/scans.ts` | 新增 | 扫描/漏洞/许可证 | T3 |
| `src/services/tech/xinchuang.ts` | 新增 | 信创/债务 | T4 |
| `src/services/tech/consistency.ts` | 新增 | 机检接口 | T0 |
| `src/services/tech/audit.ts` | 新增 | 审计检索与导出 | T4 |
| `src/pages/Tech/Overview/index.tsx` | 新增 | 看板 | T4 |
| `src/pages/Tech/Asset/index.tsx` | 新增 | 台账 | T1 |
| `src/pages/Tech/Asset/VersionDrawer.tsx` | 新增 | 版本/制品 | T1 |
| `src/pages/Tech/Asset/DependencyTab.tsx` | 新增 | 依赖拓扑 | T1 |
| `src/pages/Tech/Admission/index.tsx` | 新增 | 准入 | T2 |
| `src/pages/Tech/Baseline/index.tsx` | 新增 | 基线与变更 | T4 |
| `src/pages/Tech/SupplyChain/index.tsx` | 新增 | 供应链 | T3 |
| `src/pages/Tech/Xinchuang/index.tsx` | 新增 | 信创与债务 | T4 |
| `src/pages/Tech/Audit/index.tsx` | 新增 | 审计与回溯 | T4 |
| `src/access.ts` | 修改 | 新增 `canTechRead/Write/Execute/Export` | T0 |
| `src/app.tsx` | 修改 | 探测 `TECH_ENABLED`，菜单未启用提示 | T0 |
| `src/locales/zh-CN/menu.ts` | 修改 | 技术治理菜单文案 | T0 |
| `src/locales/en-US/menu.ts` | 修改 | 英文菜单文案 | T0 |

### 12.3 配置与交付脚本

| 文件 | 动作 | 说明 | 阶段 |
| --- | --- | --- | --- |
| `docker-compose.yml` | 修改 | 注入 `TECH_ENABLED` 等环境变量 | T0 |
| `.env.example` | 修改 | 技术治理配置段 | T0 |
| `一键部署.cmd` | 修改 | `TECH_ENABLED` 读取、`-TechEnabled`、产物校验 | T0 |
| `制作离线包.cmd` | 修改 | 技术治理产物校验与提示 | T0 |
| `scripts/check-offline-assets.mjs` | 修改 | 必需环境键增加 `TECH_ENABLED` | T0 |
| `AI 数字孪生数据中心运维技术治理模块设计与实施方案_V1.1.md` | 新增 | 本文档 | T0 |

---

## 13 风险分析与保障

| 风险 | 描述 | 应对 |
| --- | --- | --- |
| 扫描结果失真/过期 | 外部扫描器结果可能过期或与制品不一致 | 记录 scanner/规则版本/目标 digest + 校验和；超期判 `insufficient`（T4/T5） |
| 人工评分主观 | 准入结论受评审人影响 | 自动预检项最大化，人工项限权重并留痕 |
| 资产漏登 | 离线无法自动发现 | 以镜像/部署清单为基线定期 diff，漏登告警 |
| 跨库无外键 | 服务层校验失效会产生孤儿数据 | T1/T8 每日巡检 + 审计；写入口强校验 |
| 例外被滥用 | 长期例外绕过门禁 | `expire_at` 必填，过期自动失效并复检 |
| 与既有模块重复 | 三套台账/拓扑分叉 | 明确权威源与映射表（0.5-1） |
| 导入大文件 | JSON 过大拖慢查询 | 单条 ≤64KB、单批 ≤5MB，超限拆分 |

**保障措施**：技术治理小组（架构、运维、安全、数据治理、算法治理负责人）定期评审基线、例外与债务；每次阶段收尾执行 `test:tech`、`verify-deploy.ps1`、`check:deliver` 三道门禁。

---

## 14 附录

### 14.1 术语

| 术语 | 含义 |
| --- | --- |
| 技术资产 | 支撑智慧运维的平台组件、基础软件、自研与交付物 |
| 基线 | 某环境下某资产被批准的版本 |
| 例外 | 经审批临时接受的风险，到期失效 |
| 证据 | SBOM、扫描批次、信创报告、制品摘要等可校验材料 |
| insufficient | 证据缺失导致的“无法判定”，不得等同于通过 |

### 14.2 交付物清单

1. 本文档 V1.1；
2. `tech_*` 表结构与种子脚本；
3. 技术治理接口与前端 7 页面；
4. T1–T10 机检与 `verify-deploy` 扩展；
5. 单元测试与场景脚本；
6. 离线镜像与部署包（技术治理产物校验通过）。

### 14.3 与其它治理文档的关系

- 数据治理：技术资产映射 `dg_asset`，技术依赖写 `dg_lineage`；
- 算法治理：算法服务依赖的技术组件进入技术台账，组件风险回流算法发布门禁；
- 本文档：技术底座与供应链的唯一治理入口。
