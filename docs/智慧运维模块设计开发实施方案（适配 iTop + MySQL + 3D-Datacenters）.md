# 智慧运维模块设计开发实施方案（适配 iTop + MySQL + 3D-Datacenters）

> 修订版 v2.2 · 对齐 `d:\AIOPS_3D\3d-datacenter` 仓库实际技术栈
>
> 本文档既为设计说明，也是**智能体分步开发指令书**。每一步都给出：目标、改动文件、实现要求、验收标准。智能体按章节顺序执行，前一步验收通过后再进入下一步。

---

# 0. 修订说明（相对初版方案的关键调整）

初版方案的业务域划分、资源模型、表结构思路、跨系统联动方向均保留；以下与技术实现相关的部分按仓库现状修订：

| 初版方案 | 修订后 | 原因 |
|---|---|---|
| 后端 FastAPI + Pydantic | **Node.js + Express 4（CommonJS）**，新增 `server/ops/` | 仓库现有治理模块即为 Express，共用进程、鉴权、日志、迁移器 |
| 前端 Vue3 + Element Plus | **React 19 + Umi Max + Ant Design Pro**，新增 `src/pages/Ops/` | 全站已为 React/AntD，另起 Vue 等于重建外壳与登录 |
| ECharts + D3 | **@ant-design/charts（趋势） + @antv/g6（拓扑）** | 依赖已安装，无需新增 |
| 独立 `mysql-ops`、`redis`、`data-ops`、`data-gov` 容器 | **复用 `itop-db` 实例 + 独立 schema `itop_ops`**，前后端仍在 `3d-datacenter` 单镜像内 | 现有部署只有 3 个容器（前端+API / iTop / MySQL），离线交付成本低 |
| VictoriaMetrics 为必选 | **P0/P1 用 MySQL 快照与聚合表；规模化后作为可选 profile 接入** | 避免首期引入额外运维面；写入量达到千万级/天再切换 |
| APScheduler | **沿用 `server/governance/scheduler.js` 的进程内轮询模式** | 已有成熟实现，无需 Redis/独立调度进程 |
| OpenAPI 3.0 契约先行 | **TS 类型 + Service 层契约**，接口以本文档第 8 章为准 | 与现有工程习惯一致 |
| pytest | **Vitest**（`server/__tests__/*.test.js`） | 仓库测试体系 |
| 六大域新建页面 | **改造存量 mock 页面并接入真实 API** | 已有 Environment/AlertCenter/Power/Topology/Device/Port/Connection 页面 |
| 新建 `ops_sys_role_perm` 权限表 | **复用 `dg_sys_role/perm`**，新增 `ops:*` 权限点 | 统一账号与审计体系 |

**保持不变的部分**：六大资源域划分、公共运维底座能力、资产主键沿用 iTop、告警只流转不删除、采集与业务解耦、时序与关系分治（以 `MetricStore` 抽象落地）、告警与工单解耦。

## 0.1 二次修订 v2.1（阻断项与设计缺口闭环）

| 问题 | 处理 |
|---|---|
| `itop_ops` 库无创建与授权，迁移必失败 | `一键部署.cmd`、`scripts/verify-deploy.ps1` 已同步创建并授权 `itop_ops`；自检脚本新增库存在性与运维健康检查 |
| 生产启动链路只跑治理迁移与调度 | `scripts/mock-server.js` 已接入运维迁移与调度；`server/create-app.js` 已预留 `/api/ops/v1` 自动挂载（`server/ops` 落地后生效） |
| 告警指纹含 `object_key` 但表无该列 | `ops_alert` 增加 `object_type`、`object_key` |
| 持续时长无状态、规则无作用域 | 新增 `ops_rule_state`、`ops_alert_rule_scope` |
| 多厂商 OID 冲突 | 新增 `ops_metric_binding` |
| 资产重复同步 | 明确只读治理侧 `dg_asset`，新增只读投影 `ops_asset_ref` |
| 凭据与通知渠道无落点 | 新增 `ops_credential`、`ops_notify_channel` |
| 千级设备 MySQL 容量触顶 | 明确规模阈值、分区与分层聚合策略（见 5.4） |
| 页面与 mock 混合态 | 新增页面切换清单与 mock 下线步骤（见 7.2.1） |

以上代码侧改动为**渐进式接入**：`server/ops` 未落地时，现有治理模块与前端不受影响；落地后自动启用迁移、调度与路由。

## 0.2 三次修订 v2.2（第二轮阻断项与高风险闭环）

| 问题 | 处理 |
|---|---|
| **B1** 指标快照用单列 `id` 主键却要按 `collect_time` 分区，MySQL 直接报 ERROR 1503 | 主键改为 `(asset_id, metric_code, collect_time)`；分区在 0.7a 单独 `ALTER`；`latest` 模式拆到 `ops_metric_latest`（见 5.3、5.4、0.7a） |
| **B2** `ops_rule_state` 唯一键缺 `asset_id`，同规则多设备共用一个持续时长状态 | 增加 `asset_id` 列，唯一键改为 `(rule_id, asset_id, object_type, object_key)` |
| **B3** `admin` 只有静态回退矩阵才拥有 `*`，查库成功时拿不到 `ops:*` | 0.4 要求种子显式插入 `('*','全部权限')` 并映射 admin；静态矩阵同步扩展 `ops:*` |
| **B4** 集成测试服务把 `OPS_DB_NAME` 指向生产 `itop_ops` | 新增 `OPS_TEST_DB_NAME`，测试服务默认 `itop_ops_test`；一键部署同步建库授权 |
| 指纹 `asset_id|rule_code|object_key` 最长 258 字符，超出 `VARCHAR(128)` | 改为 `CHAR(64)` 存 SHA-256 十六进制 |
| 告警只有指纹去重与静默，无收敛与自动恢复 | 新增 `ops_alert_group`、`parent_alert_id`、`group_key`、`auto_clear`；0.8/0.8a 补抑制与恢复流程 |
| 10.2 声明的环境变量未在容器与部署脚本接线 | compose / `.env.example` / `apply_env` 三处补齐；新增环境变量必须三处同改（见 11.1） |
| 前端 `canOps` 与后端权限点双轨 | 7.1 / 0.11 明确按角色判定，并补 `ops:*` 前端常量 |
| 业务域表只有一行描述，智能体会自由发挥唯一键 | 5.2.1 新增"自然键矩阵"，新表必须按此定义唯一键 |
| 迁移不可追溯、种子非幂等 | `ops_schema_version` 增加 `checksum`、`status`、`error_message`；种子统一幂等写法 |

---

# 1. 方案概述

## 1.1 定位

在现有 `3d-datacenter` 工程内新增**智慧运维模块**，与数据治理模块同构、同栈、同进程、同部署包，实现六大资源域的统一采集、监控、告警、拓扑、容量、故障处置与运维台账。

## 1.2 现有底座（开发前必须理解）

| 能力 | 现状 | 关键文件 |
|---|---|---|
| 前端 | React 19 + Umi Max 4 + Ant Design Pro 6 + TypeScript | `src/`、`config/routes.ts` |
| 3D 可视化 | Three.js + React Three Fiber，已支持状态颜色与告警闪烁 | `src/components/3d/DatacenterScene.tsx` |
| 拓扑 | @antv/g6 | `src/pages/Topology` |
| 图表 | @ant-design/charts | `src/pages/*` |
| 后端 | Express 4（CommonJS），前端静态资源同容器托管 | `server/create-app.js`、`scripts/mock-server.js` |
| 数据库 | 单 MySQL 8.0 实例，治理库 schema `itop_dg`，mysql2 连接池，SQL 文件顺序迁移 | `server/governance/db.js`、`server/governance/migrate.js` |
| 调度 | 进程内 60s 轮询 + DB 行锁，无 Redis | `server/governance/scheduler.js` |
| 鉴权 | `X-DG-User` / `X-DG-Role` 请求头 + `dg_sys_role_perm` 权限点，查库失败回退静态矩阵 | `server/governance/middleware/auth.js` |
| iTop | 服务端 REST 代理，凭据只在服务端 | `server/create-app.js`、`server/governance/itop/client.js` |
| 部署 | `3d-datacenter` + `itop` + `itop-db` 三容器，离线 tar 包 | `docker-compose.yml`、`Dockerfile` |

## 1.3 数据流

```text
iTop CMDB（资产主数据，只读）
        │ 资产同步（复用治理模块采集引擎或新增 ops 资产同步任务）
        ▼
ops_collect_source / ops_collect_task（采集配置）
        │ 适配器：HTTP API / SNMP / Modbus / SSH
        ▼
原始点位 → 标准化（单位归一、值域校验）→ MetricStore
        ├─ MySQL：ops_metric_snapshot + ops_metric_rollup（P0/P1）
        └─ VictoriaMetrics（P2 可选，接口不变）
        ▼
        ├─ 分支 1：监控视图 / 趋势 / 拓扑 / 容量报表
        ├─ 分支 2：告警引擎 → ops_alert → 通知 / iTop 工单 / 3D 状态接口
        └─ 分支 3：元数据与血缘注册 → 数据治理模块（走公开 API）
```

## 1.4 交付形态

- 不新增业务容器。`server/ops/` 随 `3d-datacenter` 镜像发布。
- 数据库：同一 MySQL 实例，新增 schema `itop_ops`。
- 可选：`victoriametrics` 以 compose profile `metrics` 方式按需启用。
- 离线交付仍为 `bundle.tar` + `docker-compose.yml` + 部署手册。

---

# 2. 模块总体划分

| 子模块 | 覆盖资源域 | P0 | P1 | P2 |
|---|---|---|---|---|
| 设备运维 | 服务器、PDU、机柜、工控 | 资产同步、状态快照、故障台账 | SNMP 硬件健康、固件版本 | 备件关联 |
| 动环运维 | UPS、空调、配电、蓄电池、温湿度、水浸、烟感、门禁 | 点位模型、模拟数据、阈值告警 | Modbus 真实采集、配电链路、PUE | 电池寿命预测 |
| 存储运维 | 分布式存储、SAN、NAS、阵列 | 只读模型与容量表 | API 适配器、容量预警 | 坏盘/重构事件 |
| 网络运维 | 交换机、路由器、防火墙、光模块 | 端口/链路模型、拓扑渲染 | SNMP + LLDP 自动发现、配置备份 | 配置变更审计 |
| 安全运维 | 防火墙、WAF、IDS/IPS、堡垒机 | 事件模型与列表 | 第三方平台 API 汇聚 | 基线检查、安全工单 |
| 算力运维 | 裸金属、虚拟机、容器、GPU | 节点/虚机模型与负载页 | 虚拟化 API 适配器、超配检测 | 配额管理、算力视图 |
| 公共底座 | 全部 | 采集管理、指标模板、告警中心、iTop/3D 联动、RBAC | 容量分析、报表 | 治理元数据/血缘上报 |

## 2.1 跨模块联动规则

1. 资产主数据**只读** iTop，且由治理模块统一同步至 `dg_asset`；运维侧**只读 `dg_asset`**，不重复调用 iTop、不另建资产编码。采集配置通过 `asset_id`（iTop id/SN）关联，并落 `ops_asset_ref` 投影供列表与 3D 使用。
2. 治理模块的字典与值域是指标单位、枚举值的唯一来源；指标模板只引用，不复制。
3. 告警可一键生成 iTop 工单；告警与工单仅通过 `ops_itop_ticket_rel` 关联。
4. 3D 场景通过**拉取**批量状态接口渲染颜色与闪烁，不新增推送协议。
5. 运维元数据、指标血缘通过治理模块**公开 API** 注册，禁止直写 `dg_*` 表。

## 2.2 与数据治理模块的对应关系

| 层级 | 治理模块 | 智慧运维模块 | 复用方式 |
|---|---|---|---|
| 定义层 | 字典、编码规范、值域、业务规则 | 指标模板（单位、类型、OID/点位、值域、阈值） | 外键/编码引用 `dg_data_dict`、`dg_value_range` |
| 模型层 | 实体、关系、iTop↔3D 映射 | 设备、端口、链路、拓扑 | 复用实体命名与编码规范 |
| 底座层 | 元数据采集与注册 | 采集源、采集任务、采集日志 | 运维域作为治理元数据的一个 domain |
| 加工层 | 清洗、质量校验 | 指标单位归一、异常值剔除、脏告警过滤 | 复用质量规则结果结构 |
| 链路层 | 血缘 采集→清洗→质检→台账 | 血缘 采集任务→指标→告警→工单 | 统一血缘模型 |
| 服务层 | 数据地图、资产台账 | 运维资源地图、运维台账 | 统一入口、按域授权 |
| 管控层 | 变更审计、数据权限 | 运维操作日志、统一 RBAC | 共用账号、角色、审计字段 |
| 横切 | 告警通知 | 告警收敛、升级、通知 | 共用通知通道配置 |

---

# 3. 技术基线

- **前端**：React 19 + Umi Max + Ant Design Pro + TypeScript；图表 `@ant-design/charts`；拓扑 `@antv/g6`。
- **后端**：Node.js ≥ 20，Express 4，CommonJS（与 `server/governance` 一致）。
- **业务库**：MySQL 8.0，schema `itop_ops`（同实例，独立 schema）。
- **时序**：P0/P1 使用 MySQL `ops_metric_snapshot` / `ops_metric_rollup`；P2 可选 VictoriaMetrics，通过 `MetricStore` 抽象切换。
- **调度**：进程内轮询（复用治理调度器模式）。
- **采集协议**：HTTP API（P0）、SNMP v2c/v3（P1）、Modbus TCP（P1）、SSH（P2）。
- **测试**：Vitest + Supertest 风格接口测试。
- **交付**：Docker + docker-compose，离线 save。

## 3.1 新增依赖策略

| 阶段 | 依赖 | 说明 |
|---|---|---|
| P0 | 无新增 | 仅用 Express + mysql2 + 原生 fetch |
| P1 | `net-snmp`、`modbus-serial` | 需同步修改 `Dockerfile` 运行时 `npm install` 行 |
| P2 | 视厂商 SDK 而定 | 优先 HTTP API，避免私有库 |

> 注意：`Dockerfile` 运行时阶段当前只安装 `express mockjs mysql2`，新增依赖必须同步补入，否则容器启动报模块缺失。

---

# 4. 目标工程结构

```text
server/ops/
├── index.js                 # createOpsRouter()：汇总路由，挂载 /api/ops/v1
├── config.js                # OPS_DB_* 等环境变量（缺省回退 DG_DB_*）
├── db.js                    # mysql2 连接池（与治理模块同模式）
├── migrate.js               # 扫描 server/ops/sql/*.sql 顺序迁移
├── sql/
│   ├── 001_init.sql         # 采集/指标/告警/拓扑/台账
│   └── 002_seed_demo.sql    # 演示用采集源、指标模板、告警规则
├── middleware/
│   ├── auth.js              # 复用治理 authenticate，新增 ops 权限点校验
│   └── audit.js             # 运维操作日志
├── modules/
│   ├── collect.js           # 采集源、任务、日志、连通性测试
│   ├── metric.js            # 指标模板、指标查询
│   ├── device.js            # 设备快照、故障台账
│   ├── donghuan.js          # 动环点位、配电
│   ├── storage.js           # 存储池、磁盘、IO
│   ├── network.js           # 网络节点、端口、链路、配置备份
│   ├── security.js          # 安全事件、基线
│   ├── compute.js           # 算力节点、虚机、配额
│   ├── alert.js             # 规则、告警列表、确认/清除/关闭
│   ├── topology.js          # 拓扑关系查询与发现结果
│   ├── linkage.js           # iTop 工单、3D 状态、DGR 注册
│   └── report.js            # 日报、容量、故障统计、导出
├── engines/
│   ├── scheduler.js         # 采集/告警/报表定时任务轮询
│   ├── alert.js             # 规则匹配、收敛、升级、通知
│   ├── metric-store.js      # 写入/查询抽象（MySQL 实现）
│   └── adapters/
│       ├── base.js          # 适配器接口与重试、熔断
│       ├── http.js          # P0
│       ├── snmp.js          # P1
│       └── modbus.js        # P1
└── linkage/
    ├── itop.js              # 服务端调用 iTop REST
    ├── twin.js              # 3D 状态编排
    └── dg.js                # 调用治理公开 API

src/pages/Ops/
├── Overview/               # 总览大屏
├── Device/
├── Donghuan/
├── Storage/
├── Network/
├── Security/
├── Compute/
├── Alert/                  # 复用/接管 AlertCenter
├── Collect/
├── Topology/
└── Report/

src/services/ops/
├── client.ts               # 复用 X-DG-User/X-DG-Role 头
├── types.ts
└── *.ts                    # 按域拆分
```

---

# 5. 数据库设计（schema `itop_ops`）

## 5.1 迁移约定

- 迁移器扫描 `server/ops/sql/*.sql`，按文件名升序执行，记录在 `ops_schema_version`（含脚本 SHA-256 `checksum`）。
- 所有 DDL 使用 `CREATE TABLE IF NOT EXISTS`，失败可重跑；`ALTER`、`INSERT` 必须写成幂等形式。
- 已执行脚本内容不可原地修改：变更需新增更高版本号文件，迁移器发现同名文件 `checksum` 不一致时告警并跳过，不重复执行。
- 脚本中途失败时记录 `status='failed'` 与 `error_message`，下次启动重跑该版本；种子脚本必须使用 `INSERT ... ON DUPLICATE KEY UPDATE` 或 `INSERT IGNORE`。
- 统一字段：`create_time DATETIME NOT NULL`、`update_time DATETIME NOT NULL`、`create_by VARCHAR(64) NOT NULL DEFAULT 'system'`、`update_by VARCHAR(64) NOT NULL DEFAULT 'system'`、`deleted TINYINT NOT NULL DEFAULT 0`。
- 引擎与字符集：`ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`。
- 唯一键须包含 `deleted`，避免逻辑删除后无法重建同名记录。

## 5.2 表清单

| 分组 | 表 | 说明 |
|---|---|---|
| 采集与指标 | `ops_collect_source` | 数据源：资产、IP、协议、端口、凭据密文引用、超时 |
| | `ops_collect_task` | 任务：数据源、采集器类型、周期、指标范围、状态、下次执行 |
| | `ops_metric_template` | 指标模板：编码、名称、单位、数据类型、OID/点位、值域、域 |
| | `ops_collect_log` | 采集批次日志：耗时、成功/失败数、错误摘要 |
| 指标存储 | `ops_metric_snapshot` | 原始快照（按天分区，保留 3~7 天） |
| | `ops_metric_latest` | 最新值（主键 asset+metric），`OPS_SNAPSHOT_MODE=latest` 的唯一写入口 |
| | `ops_metric_rollup` | 5 分钟/1 天聚合，供趋势与报表 |
| 设备 | `ops_device_snapshot` | 设备状态快照（开机、CPU、内存、电源、风扇、固件） |
| | `ops_device_fault` | 故障台账（登记、维修、备件、iTop 工单号） |
| 动环 | `ops_donghuan_point` | 点位定义与最新值 |
| | `ops_donghuan_power` | 配电链路、电池组巡检记录 |
| 存储 | `ops_storage_pool` / `ops_storage_disk` / `ops_storage_io` | 池、盘、IO |
| 网络 | `ops_network_node` / `ops_network_port` / `ops_network_link` / `ops_network_backup` | 节点、端口、链路、配置备份 |
| 安全 | `ops_security_event` / `ops_security_baseline` | 事件汇聚、基线项 |
| 算力 | `ops_compute_node` / `ops_compute_vm` / `ops_compute_quota` | 节点、虚机/容器、配额 |
| 告警 | `ops_alert_rule` | 规则：指标、比较符、阈值、持续时长、级别、静默期 |
| | `ops_alert_rule_scope` | 规则作用域：全部/资产/机柜/域/标签 |
| | `ops_rule_state` | 连续满足条件状态，支撑 `duration_sec` 与重启恢复 |
| | `ops_alert` | 当前告警（按指纹去重，状态流转） |
| | `ops_alert_event` | 告警状态变更历史（不可删除） |
| | `ops_alert_group` | 收敛分组（机柜/机房/链路），支撑父子告警抑制 |
| | `ops_alert_notify_log` | 通知发送记录 |
| | `ops_notify_channel` | 钉钉/邮件渠道配置（凭据引用，不落明文） |
| 指标扩展 | `ops_metric_binding` | 按厂商/型号绑定 OID 与点位，解决同指标多厂商冲突 |
| 资产投影 | `ops_asset_ref` | 从 `dg_asset` 同步的只读投影，供列表、3D、报表使用 |
| 凭据 | `ops_credential` | 协议凭据密文（AES-GCM），主密钥来自 `OPS_SECRET_KEY` |
| 拓扑与联动 | `ops_topology_rel` / `ops_itop_ticket_rel` / `ops_twin_sync_log` | 拓扑关系、工单映射、孪生同步日志 |
| 管控 | `ops_oper_log` | 运维操作与变更日志 |

> `ops_sys_role_perm` 取消。权限统一落在治理库 `dg_sys_permission` / `dg_sys_role_perm`。

### 5.2.1 自然键矩阵（智能体必须按此定义唯一键）

> 表中"自然键"即业务幂等键。**没有稳定自然键的表不允许上线**，禁止只用自增 `id` 做幂等；采集端无法提供稳定键时必须落 `external_id` 并建唯一键。

| 表 | 唯一键 | 说明 |
|---|---|---|
| `ops_collect_source` | `(source_code, deleted)` | 一源一设备端点 |
| `ops_collect_task` | `(task_code, deleted)` | |
| `ops_metric_template` | `(metric_code, deleted)` | |
| `ops_metric_binding` | `(metric_code, vendor, model, deleted)` | |
| `ops_metric_snapshot` | 主键 `(asset_id, metric_code, collect_time)` | 分区列必须在主键内 |
| `ops_metric_latest` | 主键 `(asset_id, metric_code)` | |
| `ops_metric_rollup` | `(asset_id, metric_code, bucket_time, bucket_size)` | |
| `ops_device_snapshot` | `(asset_id)` | 每资产一行 |
| `ops_device_fault` | `(fault_no)` | |
| `ops_donghuan_point` | `(asset_id, point_code)` | 点位定义与最新值分离 |
| `ops_donghuan_power` | `(asset_id, circuit_code)` | |
| `ops_storage_pool` | `(asset_id, pool_id)` | |
| `ops_storage_disk` | `(asset_id, slot)` | |
| `ops_storage_io` | `(asset_id, disk_key, collect_time)` | |
| `ops_network_node` | `(asset_id)` | |
| `ops_network_port` | `(asset_id, if_index)` | 禁止用端口名做键 |
| `ops_network_link` | `(link_key)` | `link_key = SHA256(排序后的 A端:端口 + B端:端口)` |
| `ops_network_backup` | `(asset_id, backup_time, version)` | |
| `ops_security_event` | `(external_id)` | 源系统事件 ID |
| `ops_security_baseline` | `(asset_id, baseline_code)` | |
| `ops_compute_node` | `(asset_id)` | |
| `ops_compute_vm` | `(vm_uuid)` | |
| `ops_compute_quota` | `(asset_id, quota_code)` | |
| `ops_topology_rel` | `(src_type, src_id, dst_type, dst_id, rel_type)` | |
| `ops_itop_ticket_rel` | `(alert_id)` | 同一告警不重复建单 |
| `ops_asset_ref` | `(asset_id, deleted)` | `asset_id` 对应 `dg_asset.external_id`，缺失时回退 `asset_code` |
| `ops_credential` | `(credential_ref, deleted)` | |
| `ops_oper_log` / `ops_twin_sync_log` / `ops_alert_event` / `ops_alert_notify_log` | 无唯一键 | 只追加，不更新 |

## 5.3 核心表 DDL（智能体必须严格按此落地）

```sql
-- 迁移版本
CREATE TABLE IF NOT EXISTS ops_schema_version (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  version VARCHAR(64) NOT NULL,
  script_name VARCHAR(255) NOT NULL,
  checksum CHAR(64) NOT NULL DEFAULT '' COMMENT '脚本 SHA-256，用于发现已执行脚本被改动',
  status VARCHAR(16) NOT NULL DEFAULT 'success' COMMENT 'success/failed',
  error_message VARCHAR(1024) NULL,
  applied_time DATETIME NOT NULL,
  UNIQUE KEY uk_version (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='运维库迁移版本';

-- 采集数据源
CREATE TABLE IF NOT EXISTS ops_collect_source (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source_code VARCHAR(64) NOT NULL COMMENT '数据源编码',
  source_name VARCHAR(128) NOT NULL,
  domain_code VARCHAR(32) NOT NULL COMMENT 'device/donghuan/storage/network/security/compute',
  protocol VARCHAR(16) NOT NULL COMMENT 'http/snmp/modbus/ssh',
  asset_id VARCHAR(64) NULL COMMENT 'iTop 资产 ID/SN',
  host VARCHAR(128) NULL,
  port INT NULL,
  config_json JSON NULL COMMENT '协议参数（OID、点位、超时、凭据引用等）',
  credential_ref VARCHAR(128) NULL COMMENT '凭据引用键，密文不入本表',
  status TINYINT NOT NULL DEFAULT 1,
  last_test_time DATETIME NULL,
  last_test_result VARCHAR(32) NULL COMMENT 'ok/fail',
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_source_code (source_code, deleted),
  KEY idx_domain (domain_code),
  KEY idx_asset (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集数据源';

-- 采集任务
CREATE TABLE IF NOT EXISTS ops_collect_task (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  task_code VARCHAR(64) NOT NULL,
  task_name VARCHAR(128) NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  adapter VARCHAR(16) NOT NULL,
  interval_min INT NOT NULL DEFAULT 5,
  metric_codes JSON NULL COMMENT '为空表示按模板全采',
  timeout_ms INT NOT NULL DEFAULT 10000,
  retry_times INT NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  last_run_at DATETIME NULL,
  last_status VARCHAR(16) NULL COMMENT 'success/failed/running',
  last_error VARCHAR(512) NULL,
  next_run_at DATETIME NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_task_code (task_code, deleted),
  KEY idx_due (status, next_run_at),
  KEY idx_source (source_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集任务';

-- 指标模板
CREATE TABLE IF NOT EXISTS ops_metric_template (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  metric_code VARCHAR(64) NOT NULL,
  metric_name VARCHAR(128) NOT NULL,
  domain_code VARCHAR(32) NOT NULL,
  data_type VARCHAR(16) NOT NULL COMMENT 'number/string/boolean',
  unit VARCHAR(32) NULL COMMENT '引用 dg_data_dict 的指标单位项',
  value_range_code VARCHAR(64) NULL COMMENT '引用 dg_value_range.range_code',
  oid VARCHAR(255) NULL,
  point_addr VARCHAR(128) NULL,
  scale DECIMAL(10,4) NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_metric_code (metric_code, deleted),
  KEY idx_domain (domain_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标模板';

-- 指标快照（按天分区：主键必须包含分区列 collect_time）
CREATE TABLE IF NOT EXISTS ops_metric_snapshot (
  asset_id VARCHAR(64) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  collect_time DATETIME NOT NULL,
  value_num DECIMAL(20,4) NULL,
  value_text VARCHAR(255) NULL,
  quality TINYINT NOT NULL DEFAULT 1 COMMENT '1 正常 0 异常',
  source_id BIGINT UNSIGNED NULL,
  task_id BIGINT UNSIGNED NULL,
  create_time DATETIME NOT NULL,
  PRIMARY KEY (asset_id, metric_code, collect_time),
  KEY idx_time (collect_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标快照';

-- 指标最新值（latest 模式唯一写入口，不分区）
CREATE TABLE IF NOT EXISTS ops_metric_latest (
  asset_id VARCHAR(64) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  collect_time DATETIME NOT NULL,
  value_num DECIMAL(20,4) NULL,
  value_text VARCHAR(255) NULL,
  quality TINYINT NOT NULL DEFAULT 1,
  source_id BIGINT UNSIGNED NULL,
  task_id BIGINT UNSIGNED NULL,
  update_time DATETIME NOT NULL,
  PRIMARY KEY (asset_id, metric_code),
  KEY idx_collect_time (collect_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标最新值';

-- 指标聚合（趋势与报表用）
CREATE TABLE IF NOT EXISTS ops_metric_rollup (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(64) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  bucket_time DATETIME NOT NULL,
  bucket_size INT NOT NULL DEFAULT 300 COMMENT '秒',
  min_value DECIMAL(20,4) NULL,
  max_value DECIMAL(20,4) NULL,
  avg_value DECIMAL(20,4) NULL,
  last_value DECIMAL(20,4) NULL,
  sample_count INT NOT NULL DEFAULT 0,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_bucket (asset_id, metric_code, bucket_time, bucket_size),
  KEY idx_time (bucket_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标聚合';

-- 告警规则
CREATE TABLE IF NOT EXISTS ops_alert_rule (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_code VARCHAR(64) NOT NULL,
  rule_name VARCHAR(128) NOT NULL,
  domain_code VARCHAR(32) NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  operator VARCHAR(8) NOT NULL COMMENT 'gt/gte/lt/lte/eq/ne/absence',
  threshold DECIMAL(20,4) NULL,
  duration_sec INT NOT NULL DEFAULT 0,
  level VARCHAR(16) NOT NULL COMMENT 'critical/major/warning/info',
  silence_sec INT NOT NULL DEFAULT 300,
  notify_channels JSON NULL COMMENT '["dingtalk","email"]',
  auto_ticket TINYINT NOT NULL DEFAULT 0,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_rule_code (rule_code, deleted),
  KEY idx_domain_metric (domain_code, metric_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='告警规则';

-- 当前告警（活跃唯一约束用生成列实现）
CREATE TABLE IF NOT EXISTS ops_alert (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  alert_no VARCHAR(32) NOT NULL,
  fingerprint CHAR(64) NOT NULL COMMENT 'SHA-256(asset_id|rule_code|object_type|object_key) 十六进制',
  asset_id VARCHAR(64) NOT NULL,
  asset_name VARCHAR(128) NULL,
  object_type VARCHAR(32) NOT NULL DEFAULT 'device' COMMENT 'device/port/disk/battery/...',
  object_key VARCHAR(128) NOT NULL DEFAULT '' COMMENT '对象内唯一键，如 eth0、disk0',
  domain_code VARCHAR(32) NOT NULL,
  rule_id BIGINT UNSIGNED NOT NULL,
  metric_code VARCHAR(64) NOT NULL,
  level VARCHAR(16) NOT NULL,
  alert_value VARCHAR(64) NULL,
  threshold VARCHAR(64) NULL,
  status TINYINT NOT NULL DEFAULT 0 COMMENT '0 未确认 1 已确认 2 已清除 3 已关闭',
  first_time DATETIME NOT NULL,
  last_time DATETIME NOT NULL,
  ack_time DATETIME NULL,
  clear_time DATETIME NULL,
  close_time DATETIME NULL,
  ack_by VARCHAR(64) NULL,
  ticket_id VARCHAR(64) NULL,
  group_key VARCHAR(64) NULL COMMENT '收敛分组键，如机柜编码',
  parent_alert_id BIGINT UNSIGNED NULL COMMENT '父告警，存在时子告警只计数不通知',
  auto_clear TINYINT NOT NULL DEFAULT 1 COMMENT '1 条件恢复自动清除 0 仅标记待人工清除',
  active_key CHAR(64) GENERATED ALWAYS AS (
    IF(status IN (0,1), fingerprint, NULL)
  ) STORED COMMENT '活跃告警唯一键',
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0 COMMENT '仅用于误建数据软删；业务关闭请走 status=3',
  UNIQUE KEY uk_alert_no (alert_no, deleted),
  UNIQUE KEY uk_active (active_key, deleted),
  KEY idx_asset (asset_id),
  KEY idx_group (group_key),
  KEY idx_parent (parent_alert_id),
  KEY idx_status_time (status, last_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='当前告警';

-- 告警流转历史
CREATE TABLE IF NOT EXISTS ops_alert_event (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  alert_id BIGINT UNSIGNED NOT NULL,
  event_type VARCHAR(16) NOT NULL COMMENT 'create/ack/clear/close/upgrade/notify',
  from_status TINYINT NULL,
  to_status TINYINT NULL,
  operator VARCHAR(64) NOT NULL DEFAULT 'system',
  detail VARCHAR(512) NULL,
  create_time DATETIME NOT NULL,
  KEY idx_alert (alert_id, create_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='告警事件';

-- 告警收敛分组（一个活跃分组的 active_key 唯一）
CREATE TABLE IF NOT EXISTS ops_alert_group (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  group_key VARCHAR(64) NOT NULL COMMENT '机柜/机房/链路等收敛键',
  group_type VARCHAR(32) NOT NULL COMMENT 'cabinet/datacenter/link',
  root_alert_id BIGINT UNSIGNED NOT NULL COMMENT '根告警（如机柜掉电）',
  member_count INT NOT NULL DEFAULT 0,
  first_time DATETIME NOT NULL,
  last_time DATETIME NOT NULL,
  status TINYINT NOT NULL DEFAULT 0 COMMENT '0 活跃 1 已恢复',
  active_key VARCHAR(128) GENERATED ALWAYS AS (
    IF(status = 0, CONCAT(group_type, ':', group_key), NULL)
  ) STORED,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  UNIQUE KEY uk_group_active (active_key),
  KEY idx_root (root_alert_id),
  KEY idx_last_time (last_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='告警收敛分组';

-- 指标厂商绑定（同一 metric_code 可按厂商/型号使用不同 OID）
CREATE TABLE IF NOT EXISTS ops_metric_binding (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  metric_code VARCHAR(64) NOT NULL,
  vendor VARCHAR(64) NOT NULL DEFAULT '*' COMMENT '厂商，* 表示通配',
  model VARCHAR(64) NOT NULL DEFAULT '*' COMMENT '型号，* 表示通配',
  oid VARCHAR(255) NULL,
  point_addr VARCHAR(128) NULL,
  scale DECIMAL(10,4) NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_binding (metric_code, vendor, model, deleted),
  KEY idx_metric (metric_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='指标厂商绑定';

-- 告警规则作用域
CREATE TABLE IF NOT EXISTS ops_alert_rule_scope (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_id BIGINT UNSIGNED NOT NULL,
  scope_type VARCHAR(16) NOT NULL COMMENT 'all/asset/cabinet/domain/tag',
  scope_value VARCHAR(128) NOT NULL DEFAULT '',
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_scope (rule_id, scope_type, scope_value, deleted),
  KEY idx_rule (rule_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='告警规则作用域';

-- 规则连续匹配状态（支撑 duration_sec 与重启恢复）
CREATE TABLE IF NOT EXISTS ops_rule_state (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_id BIGINT UNSIGNED NOT NULL,
  asset_id VARCHAR(64) NOT NULL COMMENT '资产主键，必须参与唯一键，否则多设备串台',
  object_type VARCHAR(32) NOT NULL,
  object_key VARCHAR(128) NOT NULL,
  first_match_time DATETIME NOT NULL,
  last_eval_time DATETIME NOT NULL,
  match_count INT NOT NULL DEFAULT 1,
  state VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT 'pending/firing/recovered',
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  UNIQUE KEY uk_state (rule_id, asset_id, object_type, object_key),
  KEY idx_last_eval (last_eval_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='规则匹配状态';

-- 通知渠道
CREATE TABLE IF NOT EXISTS ops_notify_channel (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  channel_code VARCHAR(64) NOT NULL,
  channel_name VARCHAR(128) NOT NULL,
  channel_type VARCHAR(16) NOT NULL COMMENT 'dingtalk/email/webhook',
  config_json JSON NULL COMMENT 'webhook、SMTP 主机等非敏感配置',
  credential_ref VARCHAR(128) NULL COMMENT '引用 ops_credential',
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_channel (channel_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='通知渠道';

-- 资产只读投影（来源：itop_dg.dg_asset，由运维同步任务刷新）
CREATE TABLE IF NOT EXISTS ops_asset_ref (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  asset_id VARCHAR(128) NOT NULL COMMENT '取 dg_asset.external_id，缺失时回退 asset_code',
  asset_code VARCHAR(128) NULL,
  asset_name VARCHAR(128) NULL,
  asset_type VARCHAR(32) NULL COMMENT 'datacenter/cabinet/device',
  itop_class VARCHAR(64) NULL,
  domain_code VARCHAR(32) NULL,
  datacenter_code VARCHAR(64) NULL,
  cabinet_code VARCHAR(64) NULL,
  status VARCHAR(32) NULL,
  sync_time DATETIME NOT NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_asset (asset_id, deleted),
  KEY idx_code (asset_code),
  KEY idx_domain (domain_code),
  KEY idx_cabinet (cabinet_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='资产只读投影';

-- 协议凭据密文
CREATE TABLE IF NOT EXISTS ops_credential (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  credential_ref VARCHAR(128) NOT NULL,
  credential_type VARCHAR(16) NOT NULL COMMENT 'snmp/modbus/http/ssh',
  cipher_text TEXT NOT NULL COMMENT 'AES-256-GCM 密文（base64）',
  iv VARCHAR(64) NOT NULL,
  key_version INT NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_credential (credential_ref, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='协议凭据';
```

> 其余业务表（设备、动环、存储、网络、安全、算力、拓扑、联动、审计）按上述字段规范由智能体在 `001_init.sql` 中一并生成；**唯一键必须按 5.2.1 自然键矩阵定义**，字段类型可参考 `dg_asset`（`external_id` / `asset_code` 均为 `VARCHAR(128)`）。

## 5.4 容量、分区与保留策略

按默认采集参数估算（1000 设备 × 20 指标 × 5 分钟）：

| 项 | 数值 |
|---|---|
| 每日快照行数 | 5,760,000 |
| 7 天快照行数 | 约 4032 万 |
| 计入索引后空间 | 约 8~12 GB（还与行宽有关） |
| 同实例还承载 | iTop 事务库、`itop_dg` 治理库 |

**规模结论（必须写入验收基线）**：

- **≤200 设备**：MySQL 方案可长期运行，保留 7 天快照 + 30 天 5 分钟聚合。
- **200~1000 设备**：快照只保留 3 天，并启用按天分区；5 分钟聚合保留 30 天、1 天聚合保留 1 年。
- **≥1000 设备**：**P1 即需接入 VictoriaMetrics**（不再等到 P2），MySQL 仅保留告警与聚合结果。

**落地要求**：

1. `ops_metric_snapshot` 主键固定为 `(asset_id, metric_code, collect_time)`；**禁止先建单列 `id` 主键再分区**，否则 MySQL 报 `ERROR 1503`（分区列必须包含在所有唯一键/主键中）。
2. 分区由 0.7a 的 `ALTER TABLE ... PARTITION BY RANGE (TO_DAYS(collect_time))` 单独添加，并保留一个 `pmax` 分区；新增次日分区必须 `REORGANIZE PARTITION pmax`，`ADD PARTITION` 在存在 `pmax` 时不可用。
3. 清理任务每日 02:00 执行，优先 `DROP PARTITION`；单次 `DELETE` 必须 `LIMIT 5000` 分批，删除前把统计写入 `ops_collect_log` 汇总字段。
4. 聚合分层：5 分钟 rollup（30 天）→ 1 天 rollup（1 年）；聚合任务幂等 upsert，可重跑。
5. `OPS_SNAPSHOT_MODE=latest` 时：写入只落 `ops_metric_latest`（主键 asset+metric），**不写快照分区表**；历史趋势只读 rollup。因此 5 分钟聚合必须由采集写入路径同步计算，**不允许回读快照表**（latest 模式没有历史行）。
6. 所有分区与保留参数通过环境变量配置：`OPS_SNAPSHOT_MODE`、`OPS_SNAPSHOT_RETAIN_DAYS`、`OPS_ROLLUP_5M_RETAIN_DAYS`、`OPS_ROLLUP_1D_RETAIN_DAYS`；这些变量必须同时出现在 compose、`.env.example` 与 `一键部署.cmd` 白名单中。

---

# 6. 接口设计（`/api/ops/v1`）

## 6.1 统一约定

- 响应体与治理模块一致：`{ success, errorCode, errorMessage, traceId, data }`。
- 鉴权：请求头 `X-DG-User`、`X-DG-Role`；权限点形如 `ops:read`、`ops:write`、`ops:execute`、`ops:export`、`ops:alert:ack`、`ops:domain:<domain>`。
- 分页参数统一 `page`、`pageSize`；返回 `{ list, total, page, pageSize }`。
- 错误码前缀 `OPS-`：`OPS-4010` 未认证、`OPS-4030` 无权限、`OPS-4040` 不存在、`OPS-4090` 冲突、`OPS-5001` 数据库不可用、`OPS-5020` 上游不可达。

## 6.2 接口分组

| 分组 | 方法与路径 | 说明 |
|---|---|---|
| 健康 | `GET /health` | 服务与 DB 状态 |
| 采集源 | `GET/POST /collect/sources`，`GET/PUT/DELETE /collect/sources/:id` | CRUD |
| | `POST /collect/sources/:id/test` | 连通性测试（按协议） |
| 采集任务 | `GET/POST /collect/tasks`，`PUT/DELETE /collect/tasks/:id` | CRUD |
| | `POST /collect/tasks/:id/run` | 手动触发一次 |
| | `GET /collect/logs` | 采集日志分页 |
| 指标模板 | `GET/POST /metrics/templates`，`PUT/DELETE /metrics/templates/:id` | CRUD |
| | `GET/POST /metrics/bindings`，`PUT/DELETE /metrics/bindings/:id` | 厂商/型号级 OID 绑定 |
| | `GET /metrics/query` | `assetId`、`metricCode`、`from`、`to`、`step` |
| | `GET /metrics/latest` | 批量最新值，供列表页 |
| 资产投影 | `GET /assets`、`POST /assets/sync` | 只读查询 `dg_asset` 投影，手动触发同步 |
| 凭据 | `GET /collect/credentials`、`POST /collect/credentials` | 仅返回元数据，密文不出接口 |
| 设备 | `GET /device/snapshots`、`GET/POST /device/faults` | 快照、故障台账 |
| 动环 | `GET /donghuan/points`、`GET /donghuan/power` | 点位、配电 |
| 存储 | `GET /storage/pools`、`GET /storage/disks`、`GET /storage/io` | 池/盘/IO |
| 网络 | `GET /network/nodes`、`GET /network/ports`、`GET /network/links`、`GET /network/backups` | 网络域 |
| | `POST /network/discover` | 触发 LLDP 发现（P1） |
| 安全 | `GET /security/events`、`GET /security/baselines` | 安全域 |
| 算力 | `GET /compute/nodes`、`GET /compute/vms`、`GET /compute/quotas` | 算力域 |
| 告警规则 | `GET/POST /alert/rules`，`PUT/DELETE /alert/rules/:id` | CRUD |
| | `PUT /alert/rules/:id/scopes` | 规则作用域维护 |
| 通知渠道 | `GET/POST /alert/channels`，`PUT/DELETE /alert/channels/:id` | 钉钉/邮件渠道 |
| 告警 | `GET /alerts`、`GET /alerts/:id` | 列表/详情 |
| | `POST /alerts/:id/ack`、`/clear`、`/close` | 状态流转 |
| | `POST /alerts/:id/ticket` | 生成 iTop 工单 |
| 拓扑 | `GET /topology/nodes`、`GET /topology/links` | 拓扑数据 |
| 联动 | `GET /twin/status?ids=a,b` | 3D 批量状态 |
| | `POST /linkage/dg/metadata` | 元数据/血缘上报（P2） |
| 总览 | `GET /overview/summary` | 大屏指标卡 |
| 报表 | `GET /reports/daily`、`GET /reports/capacity`、`GET /reports/faults` | 报表与导出 |

## 6.3 关键联动契约

### 6.3.1 3D 状态（`GET /api/ops/v1/twin/status`）

```json
{
  "success": true,
  "data": [
    {
      "assetId": "SRV-0001",
      "status": "normal",
      "alertCount": 0,
      "topAlert": null
    },
    {
      "assetId": "SRV-0002",
      "status": "critical",
      "alertCount": 2,
      "topAlert": {
        "alertNo": "AL20261125001",
        "level": "critical",
        "metricCode": "cpu_usage",
        "value": "98.2"
      }
    }
  ]
}
```

`status` 取值与 3D 场景现有渲染对齐：`normal | warning | critical`。

### 6.3.2 iTop 工单（`POST /api/ops/v1/alerts/:id/ticket`）

- 请求：`{ "title": "...", "description": "...", "priority": 2 }`（可选覆盖默认值）。
- 服务端调用 iTop REST，凭据来自 `ITOP_BASE_URL` / `ITOP_API_USER` / `ITOP_API_KEY`。
- 成功写 `ops_itop_ticket_rel` 并回填 `ops_alert.ticket_id`。
- 失败返回 `OPS-5020`，告警状态不变，允许重试。

### 6.3.3 治理注册（`POST /api/ops/v1/linkage/dg/metadata`）

- 请求：`{ "domain": "ops", "items": [ { "type": "metric", "code": "...", "name": "...", "unit": "...", "lineage": [...] } ] }`
- ops 侧通过 HTTP 调用治理公开接口，使用服务账号头 `X-DG-User: ops-service`、`X-DG-Role: engineer`。
- 若治理侧暂无外部注册入口，在 P2 步骤中先补治理接口，再对接。

---

# 7. 前端设计

## 7.1 菜单与路由

在 `config/routes.ts` 中，于 `/governance` 之后新增同级 `/ops` 分组（权限 `access: 'canOps'`）：

> `canOps` 的判定口径：前端 `src/access.ts` 现阶段基于 mock `currentUser.role`，因此定义为 `role in ['admin','engineer','operator']`；`viewer` 仅保留只读入口。后端仍以 `ops:*` 权限点为准，两者必须在 0.11 保持一致。

| 路径 | 页面 | 说明 |
|---|---|---|
| `/ops` | 重定向 `/ops/overview` | |
| `/ops/overview` | 总览大屏 | 机房态势、告警总览、容量 |
| `/ops/device` | 设备运维 | 复用 `Device` 页面的列表与详情结构 |
| `/ops/donghuan` | 动环运维 | 复用 `Environment` 页面 |
| `/ops/storage` | 存储运维 | 新增 |
| `/ops/network` | 网络运维 | 端口/链路复用 `Port`、`Connection` |
| `/ops/security` | 安全运维 | 新增 |
| `/ops/compute` | 算力运维 | 新增 |
| `/ops/alert` | 告警中心 | 复用 `AlertCenter` 并接真实 API |
| `/ops/collect` | 采集管理 | 新增 |
| `/ops/topology` | 拓扑视图 | 复用 `Topology`（G6） |
| `/ops/report` | 报表台账 | 新增 |

同时在 `src/locales/zh-CN/menu.ts`、`src/locales/en-US/menu.ts` 补充菜单键，避免未翻译告警。

> 旧入口处理：`/monitor/alert`、`/monitor/environment` 不做长期并存。上线 `/ops/alert`、`/ops/donghuan` 后，旧路由在 `routes.ts` 中设置 `hideInMenu: true` 并 `redirect` 到新路由，保留一个版本周期后删除。

## 7.2 页面复用原则

1. **不复制页面**：优先把现有 mock 页面改造成真实数据源，必要时在原文件内切换数据服务。
2. 列表页统一使用 ProTable，详情页统一 ProDescriptions，趋势图统一 `@ant-design/charts`。
3. 告警确认、工单生成、导出复用现有弹窗与导出组件。
4. 3D 页面不新增渲染逻辑，仅在拉取状态时替换数据来源。

### 7.2.1 页面切换与 mock 下线清单

| 页面 | 旧数据源 | 新数据源 | 切换动作 | mock 下线 |
|---|---|---|---|---|
| 告警中心 | `mock/alert.mock.ts` + `services/idc` | `/api/ops/v1/alerts` | 替换服务层，保留交互 | 切换验收后删除 `alert.mock.ts` 与旧路由 |
| 动环 | `mock/environment.mock.ts` | `/api/ops/v1/donghuan/points` | 同上 | 删除 `environment.mock.ts` |
| 配电 | `mock/powerTopology.mock.ts` | `/api/ops/v1/donghuan/power` | 同上 | 删除 `powerTopology.mock.ts` |
| 网络拓扑 | `mock/port.mock.ts`、`mock/connection.mock.ts` | `/api/ops/v1/network/*`、`/topology/*` | 同上 | 删除对应 mock |
| 设备/PDU/机柜 | `mock/device.mock.ts`、`mock/pdu.mock.ts`、`mock/cabinet.mock.ts` | `/api/ops/v1/device/*` | 同上 | 分页切换，最后删除 |
| 3D 场景 | mock 设备状态 | `/api/ops/v1/twin/status` | 仅替换状态来源 | 保留静态场景配置 |

切换原则：**一页一验收**，页面显示"数据来源：实时/演示"标识；禁止长期双源并存。`mock-dist` 构建产物在全部切换完成后同步清理。

## 7.3 服务层

新增 `src/services/ops/client.ts`，与治理客户端同构：

```ts
// 复用身份头，统一错误提取
export async function opsRequest<T>(path: string, options?: RequestOptions): Promise<T>
```

所有页面只能通过 `src/services/ops/*` 调用后端，禁止页面内直接 `request()`。

---

# 8. 智能体分步开发指令（核心章节）

> 执行规则：严格按步骤顺序；每步完成后运行 `npm run tsc` 与相关 Vitest 用例；验收标准全部满足才进入下一步。禁止一次性生成全部代码。

## P0：公共底座闭环（模拟数据即可验收）

### 步骤 0.0 环境与权限预检（新增）

- **目标**：在写代码前排除环境性阻断。
- **动作**：
  1. 确认 `itop_ops` schema 已由 `一键部署.cmd` 创建，且 `itop` 用户具备 `ALL PRIVILEGES`；已有环境需手工补授权。
  2. 确认 `.env` 存在 `OPS_DB_*`，且 `OPS_DB_NAME` 与部署脚本一致。
  3. 确认容器到设备管理网段可达（SNMP 161/UDP、Modbus 502/TCP、SSH 22）；不可达时先确定采集器部署位置，不要进入 P1。
  4. 确认 `dg_asset` 已有数据（治理模块完成一次 iTop 采集），否则先跑治理采集任务。
- **验收**：以下 SQL 在 `itop-db` 内执行成功：
  `SHOW DATABASES LIKE 'itop_ops';`、`SELECT COUNT(*) FROM itop_dg.dg_asset;`
- **失败处理**：权限不足时停止开发，先修部署脚本；资产为空时先治理采集，不允许运维侧自行同步 iTop。

### 步骤 0.1 基线确认

- **目标**：确认本地可启动、测试可跑。
- **动作**：
  1. 阅读 `server/create-app.js`、`server/governance/index.js`、`server/governance/db.js`、`server/governance/migrate.js`、`src/services/governance/client.ts`。
  2. 运行 `npm run dev:api` 与 `npm run tsc`，记录现有基线。
- **验收**：`/healthz` 返回 ok；`npm run tsc` 无错误。

### 步骤 0.2 运维库迁移器与建表

- **改动文件**：`server/ops/config.js`、`server/ops/db.js`、`server/ops/migrate.js`、`server/ops/sql/001_init.sql`、`server/ops/sql/002_seed_demo.sql`
- **实现要求**：
  1. `config.js` 读取 `OPS_DB_HOST/PORT/USER/PASSWORD/NAME`，缺省回退 `DG_DB_*`，库名默认 `itop_ops`。
  2. `db.js` 复制治理模块连接池模式（`timezone '+08:00'`、`dateStrings true`、参数化查询）。
  3. `migrate.js` 扫描 `server/ops/sql`，版本表 `ops_schema_version`，逻辑与治理迁移器一致。
  4. 按第 5.3 章落地核心表，其余表按 5.2 清单补齐。
  5. `002_seed_demo.sql` 插入 3 个演示数据源（HTTP）、5 个指标模板、2 条告警规则。
- **验收**：启动时自动建库建表；`SELECT COUNT(*) FROM ops_metric_template` = 5；重复启动不重复执行脚本。
- **测试**：`server/__tests__/ops.migrate.test.js`。

### 步骤 0.2a 部署脚本与库授权（新增，阻断项）

- **改动文件**：`一键部署.cmd`、`scripts/verify-deploy.ps1`、`.env.example`、`docker-compose.yml`
- **实现要求**：
  1. `一键部署.cmd` 在准备治理库的同一段 SQL 中创建 `OPS_DB_NAME` 与 `OPS_TEST_DB_NAME` 并授权给 `itop` 用户；两者支持从 `.env` 读取，默认 `itop_ops` / `itop_ops_test`。
  2. `verify-deploy.ps1` 增加 `OpsDbName`、`OpsTestDbName`、`OpsEnabled` 参数：`OPS_ENABLED=false` 时跳过运维库检查，仅 WARN；测试库缺失仅 WARN。
  3. `.env.example` 与 `docker-compose.yml` 增加全部 `OPS_*`（含 `OPS_SECRET_KEY`、`OPS_SNAPSHOT_MODE`、保留天数与 `OPS_SKIP_MIGRATION`）；`apply_env` 白名单同步 `OPS_TEST_DB_NAME` / `OPS_ENABLED`。
  4. 集成测试服务（`3d-datacenter-test`）的 `OPS_DB_NAME` 必须指向 `OPS_TEST_DB_NAME`，禁止复用生产 `itop_ops`。
- **验收**：全新环境执行一键部署后，`SHOW DATABASES` 可见 `itop_ops` 与 `itop_ops_test`；自检脚本输出 `ops database itop_ops exists`；`OPS_ENABLED=false` 时自检不因运维库缺失而失败。
- **说明**：该步骤的代码已在方案 v2.1/v2.2 同步落地，开发时只需回归验证。

### 步骤 0.3 路由骨架与统一响应

- **改动文件**：`server/ops/index.js`、`server/ops/middleware/errors.js`、`server/create-app.js`
- **实现要求**：
  1. `createOpsRouter()` 暴露 `GET /health`，返回服务名与 DB 状态。
  2. 统一 `success/fail/errorHandler/asyncHandler`，结构对齐治理模块。
  3. 在 `create-app.js` 中，于治理路由之后、`/healthz` 之前挂载 `app.use('/api/ops/v1', createOpsRouter())`。
- **验收**：`GET /api/ops/v1/health` 返回 `{ success: true, data: { service: 'ok', db: 'ok' } }`；`OPS_ENABLED=false` 时不挂载路由且现有功能不受影响。

### 步骤 0.3a 生产启动链路接入（新增，阻断项）

- **改动文件**：`scripts/mock-server.js`、`server/create-app.js`
- **实现要求**：
  1. `mock-server.js` 在治理迁移之后执行 `runOpsMigrations()`，在治理调度之后启动 `startOpsScheduler()`；通过 `fs.existsSync(server/ops/migrate.js)` 做渐进式判断，未落地时仅打印警告。
  2. `create-app.js` 通过 `tryCreateOpsRouter()` 在 `server/ops/index.js` 存在时挂载 `/api/ops/v1`，位于治理路由之后、`/healthz` 之前。
  3. 启动顺序固定：治理迁移 → 运维迁移 → 治理调度 → 运维调度 → 创建 App。
- **验收**：容器日志出现运维迁移成功记录；`docker restart` 后任务不丢失；删除 `server/ops` 目录时服务仍可正常启动。
- **说明**：该步骤的代码已在方案 v2.1 同步落地，开发时做回归验证即可。

### 步骤 0.4 鉴权与权限点

- **改动文件**：`server/ops/middleware/auth.js`、`server/ops/index.js`、`server/governance/sql/011_seed_ops_permission.sql`
- **实现要求**：
  1. 复用 `server/governance/middleware/auth.js` 的 `authenticate`，新增 `requireOpsPerm(perm)`。
  2. 权限点：`ops:read`、`ops:write`、`ops:execute`、`ops:export`、`ops:alert:ack`；域权限 `ops:domain:<code>`。
  3. 角色映射：`admin → *`；`engineer → ops:read/write/execute/export/alert:ack`；`operator → ops:read/execute/alert:ack`；`viewer → ops:read`。
  4. **注意** `resolveRolePermissions` 的语义是"查库有结果就只返回库里的权限点，不合并静态矩阵"，因此种子文件必须完整写入下列内容，否则查库成功后 `admin` 也会 403：
     - `dg_sys_permission` 插入 `('*', '全部权限')` 与全部 `ops:*` 权限点；
     - `admin` 关联 `*`（以及全部 `ops:*` 作为兜底）；
     - `engineer/operator/viewer` 按第 3 条显式关联对应 `ops:*`。
  5. 种子统一使用 `INSERT IGNORE` / `INSERT ... ON DUPLICATE KEY UPDATE` + `SELECT ... JOIN`，保证重复执行不报错、不产生重复行；文件命名 `011_seed_ops_permission.sql`，由治理迁移器执行。
  6. 同步扩展 `auth.js` 的静态回退矩阵 `ROLE_PERMISSIONS`，加入 `ops:*`；否则 `DG_SKIP_MIGRATION=1` 或治理库不可用时，除 `admin` 外所有角色对运维接口都是 403。
- **验收**：无 `X-DG-User` 返回 401；`viewer` 调写接口返回 403；`admin` 全通；**`DG_SKIP_MIGRATION=1` 下 `admin` 与 `engineer` 权限仍符合预期**。
- **测试**：`server/__tests__/ops.auth.test.js`。

### 步骤 0.5 采集源 / 任务 / 模板 CRUD

- **改动文件**：`server/ops/modules/collect.js`、`server/ops/modules/metric.js`
- **实现要求**：
  1. 列表支持分页、`domain`、`protocol`、`status`、关键字过滤。
  2. 写操作记录 `ops_oper_log`。
  3. 删除为逻辑删除；`source_code`/`task_code`/`metric_code` 唯一。
  4. 连通性测试接口先返回 `{ supported: true }` 占位，P1 接真实适配器。
  5. 提供 `POST /collect/sources/bulk-from-assets`：按 `datacenter_code` / `cabinet_code` / `domain` 从 `dg_asset` 批量生成采集源（默认 `status=0` 停用），避免千级设备逐条录入。
- **验收**：CRUD 全通；重复编码返回 `OPS-4090`；分页结构符合 6.1。

### 步骤 0.6 采集调度与 HTTP 适配器

- **改动文件**：`server/ops/engines/scheduler.js`、`server/ops/engines/adapters/base.js`、`server/ops/engines/adapters/http.js`、`server/ops/index.js`
- **实现要求**：
  1. 调度器每 60s 扫描 `status=1 AND next_run_at <= now` 的任务，单任务不并发。
  2. 适配器接口：`test(source)`、`collect(source, task, templates)`；统一超时、重试、异常包装。
  3. HTTP 适配器支持 GET/POST JSON 与字段映射（`config_json.mapping`）。
  4. 采集结果按 `OPS_SNAPSHOT_MODE` 分流：`history` 写 `ops_metric_snapshot`，`latest` 写 `ops_metric_latest`；成功/失败写 `ops_collect_log`，更新任务状态与 `next_run_at`。
  5. 单源失败不影响同批次其他源（熔断计数器）。
  6. HTTP 适配器安全约束：`host` 仅允许私网网段或配置的允许列表；禁止跳转到 `169.254.169.254`、`127.0.0.1` 等地址；关闭自动重定向；响应体上限 2MB；并发与超时上限可配。
  7. 两条写入路径都必须同步产出 5 分钟聚合所需的原始点（latest 模式不能回读快照表）。
- **验收**：演示数据源可产出快照；人为断网后日志为 failed 且下轮仍执行。
- **测试**：`server/__tests__/ops.collector.test.js`。

### 步骤 0.7 指标存储抽象与查询

- **改动文件**：`server/ops/engines/metric-store.js`、`server/ops/modules/metric.js`
- **实现要求**：
  1. 接口固定：`writeBatch(points)`、`query({ assetId, metricCode, from, to, step })`、`latest(assetIds, metricCodes)`。
  2. MySQL 实现按 `OPS_SNAPSHOT_MODE` 写 `ops_metric_latest` 或 `ops_metric_snapshot`；`latest()` 一律读 `ops_metric_latest`；`query()` 按 `step` 优先读 rollup，缺失时回退快照聚合（latest 模式无历史行，直接返回 rollup）。
  3. 聚合任务：每 5 分钟把窗口内写入点聚合进 rollup（幂等 upsert）；latest 模式必须使用写入缓冲，不能回读快照表。
  4. 写入前做单位/值域校验，异常值标记 `quality=0` 并过滤告警。
- **验收**：写入 100 条后 `GET /metrics/query` 返回正确点数；同日重跑聚合不产生重复行。

### 步骤 0.7a 分区、清理与分层聚合（新增）

- **改动文件**：`server/ops/sql/001_init.sql`（分区）、`server/ops/engines/metric-store.js`、`server/ops/engines/scheduler.js`
- **实现要求**：
  1. 分区通过 `ALTER TABLE ops_metric_snapshot PARTITION BY RANGE (TO_DAYS(collect_time))` 添加，并保留 `pmax`；主键必须已含 `collect_time`。`OPS_SNAPSHOT_MODE=latest` 时不建分区、不写快照表。
  2. 次日分区使用 `REORGANIZE PARTITION pmax INTO (PARTITION p_YYYYMMDD VALUES LESS THAN (TO_DAYS('YYYY-MM-DD')), PARTITION pmax VALUES LESS THAN MAXVALUE)`；存在 `pmax` 时禁止 `ADD PARTITION`。
  3. 每日 02:00 清理：优先 `DROP PARTITION`；保留天数由 `OPS_SNAPSHOT_RETAIN_DAYS` 控制。
  4. 聚合分层：5 分钟 rollup（`OPS_ROLLUP_5M_RETAIN_DAYS`）+ 1 天 rollup（`OPS_ROLLUP_1D_RETAIN_DAYS`）。
  5. `latest` 模式：`ops_metric_latest` 每个资产+指标恒为 1 行；5 分钟聚合由采集写入路径同步产出。
- **验收**：模拟 3 天数据后清理任务只删除过期分区；`latest` 模式下同一资产+指标行数恒为 1；聚合重跑不产生重复；分区表可成功创建（含 `pmax`）。
- **测试**：`server/__tests__/ops.metric-retention.test.js`。

### 步骤 0.8 告警规则、引擎与告警中心 API

- **改动文件**：`server/ops/modules/alert.js`、`server/ops/engines/alert.js`、`server/ops/engines/scheduler.js`
- **实现要求**：
  1. 规则评估基于 `ops_metric_latest`（`history` 模式读每个资产+指标的最近一条快照）与 `duration_sec`；支持 `absence`（超时无数据）。
  2. 指纹 `fingerprint = SHA256(asset_id|rule_code|object_type|object_key)`，存 64 位十六进制，依赖 `uk_active` 实现去重。
  3. 写入统一用 `INSERT ... ON DUPLICATE KEY UPDATE`；并发场景必须捕获 `ER_DUP_ENTRY` 转为 UPDATE，禁止把重复键当失败。
  4. 状态机：`0 未确认 → 1 已确认 → 2 已清除 → 3 已关闭`；每次流转写 `ops_alert_event`。
  5. 自动恢复：`auto_clear=1` 时条件恢复由引擎写 `status=2` 并记录 `ops_alert_event(recovered)`；`auto_clear=0` 只标记待人工清除。
  6. 同一指纹在 `silence_sec` 内只更新 `last_time`，不重复通知。
  7. 通知：钉钉/邮件先写 `ops_alert_notify_log` 并留 `TODO` 适配器，P0 可用日志通道。
  8. 升级：未确认超过阈值（如 15 分钟）自动升级级别并二次通知。
  9. 收敛：`group_key` 相同且存在根告警时，子告警写 `parent_alert_id`、只累加 `ops_alert_group.member_count`、不发送通知；根告警恢复后重新评估子告警。
- **验收**：阈值触发产生 1 条告警；并发重复触发仍为 1 条；确认/清除/关闭均可追溯；条件恢复自动清除；机柜级根告警存在时子告警不重复通知。
- **测试**：`server/__tests__/ops.alert.test.js`（阈值、去重、状态机、升级）。

### 步骤 0.8a 规则作用域与持续时长状态（新增）

- **改动文件**：`server/ops/modules/alert.js`、`server/ops/engines/alert.js`、`server/ops/sql/001_init.sql`
- **实现要求**：
  1. 规则支持 `scope_type`（all/asset/cabinet/domain/tag）与 `scope_value`，评估前先求交集。
  2. 每次评估按 `(rule_id, asset_id, object_type, object_key)` upsert `ops_rule_state`；`now - first_match_time >= duration_sec` 才触发。唯一键必须含 `asset_id`，否则同规则多设备串台。
  3. 条件恢复后置 `state=recovered` 并清理状态；进程重启后从表恢复，不重置计时。
  4. 告警写入 `object_type`、`object_key`，指纹由二者与 `asset_id`、`rule_code` 共同参与 SHA-256。
  5. 机柜/机房级根告警（如 PDU 掉电）先入 `ops_alert_group`，同组子告警继承 `group_key`。
- **验收**：`duration_sec=300` 时前 4 分钟不告警、第 5 分钟告警；重启后计时连续；机柜级阈值只影响该机柜资产；**两台设备命中同一规则时独立计时、互不覆盖**。
- **测试**：`server/__tests__/ops.alert-scope.test.js`。

### 步骤 0.8b 通知渠道与凭据管理（新增）

- **改动文件**：`server/ops/modules/alert.js`、`server/ops/engines/alert.js`、`server/ops/linkage/credential.js`、`server/ops/sql/001_init.sql`
- **实现要求**：
  1. `ops_notify_channel` 维护钉钉/邮件/Webhook；`config_json` 只放非敏感项，密钥走 `credential_ref`。
  2. `ops_credential` 使用 AES-256-GCM 加密，主密钥来自 `OPS_SECRET_KEY`（缺失时启动告警并禁止写入）。
  3. 通知发送写 `ops_alert_notify_log`，失败重试 2 次并记录原因。
  4. 凭据接口只返回 `credential_ref/type/status`，任何响应不得包含密文或明文。
  5. `OPS_SECRET_KEY` 必须同时出现在 `.env.example`、`docker-compose.yml` 与 `一键部署.cmd` 白名单；容器内取不到时启动即告警，并禁止凭据写入。
- **验收**：渠道测试通知成功；接口响应无敏感字段；`OPS_SECRET_KEY` 缺失时写入被拒绝并给出明确错误码。
- **测试**：`server/__tests__/ops.credential.test.js`。

### 步骤 0.9 iTop 工单联动

- **改动文件**：`server/ops/linkage/itop.js`、`server/ops/modules/linkage.js`
- **实现要求**：
  1. 服务端构造 iTop REST 请求，凭据只从环境变量读取。
  2. 超时 10s、失败重试 1 次；返回结构解析出工单号。
  3. 成功写 `ops_itop_ticket_rel`，回填 `ops_alert.ticket_id`，记录事件。
  4. 支持 `auto_ticket=1` 的规则自动建单，且同一告警不重复建单。
- **验收**：iTop 不可达时返回 `OPS-5020` 且告警不变；可用时生成工单号并落库。

### 步骤 0.10 3D 状态接口与前端接入

- **改动文件**：`server/ops/modules/linkage.js`、`src/services/ops/client.ts`、`src/pages/Datacenter3D`（或场景数据源）
- **前置校验（新增）**：抽样比对 3D 场景设备 id 与 `dg_asset.external_id`/`asset_code`，确认映射规则；不一致时先落 `ops_asset_ref` 映射，禁止直接按名称模糊匹配。
- **实现要求**：
  1. `GET /twin/status?ids=` 聚合活跃告警，按最高级别映射 `normal/warning/critical`；支持 `datacenterId`、`domain` 过滤。
  2. 服务端增加 15s 内存缓存，避免多前端并发时重复聚合；返回体只含渲染必需字段。
  3. 前端以 15~30s 轮询替换 3D 场景的设备状态来源；不修改 `DatacenterScene` 的渲染逻辑。
  4. 点击设备可跳转告警详情（`/ops/alert?assetId=`）。
- **验收**：映射抽检 20 台全部一致；制造告警后 30s 内 3D 设备变色并闪烁；清除后恢复；1000 台查询响应 < 500ms。

### 步骤 0.11 前端页面与菜单

- **改动文件**：`config/routes.ts`、`src/access.ts`、`src/locales/zh-CN/menu.ts`、`src/locales/en-US/menu.ts`、`src/pages/Ops/**`、`src/services/ops/**`
- **实现要求**：
  1. 新增 `canOps` 权限（`role in ['admin','engineer','operator']`）；同时在 `src/services/admin/constants.ts` 增加 `ops:read/write/execute/export/alert:ack` 常量与角色默认映射，保证按钮级 `hasPerm('ops:write')` 与后端一致。
  2. 优先完成：`Overview`、`Collect`、`Alert`、`Device`、`Donghuan`。
  3. 页面统一接入 `opsRequest`，列表/详情/趋势组件复用现有模式。
  4. 存量 `AlertCenter`、`Environment` 页面改造为真实数据源，保留原交互。
  5. 按 7.2.1 清单逐页切换，页面标注数据来源；旧路由 `hideInMenu` 并 `redirect`。
  6. 切换验收通过后再删除对应 mock 文件，最后重建 `mock-dist`。
- **验收**：菜单可见且受权限控制；五个页面数据来自 `/api/ops/v1`；`npm run tsc` 通过；已切换页面无 mock 请求残留。

### 步骤 0.12 P0 验收

- **动作**：执行 `npm run tsc`、`npm run test`；手工走通「演示数据源采集 → 指标趋势 → 阈值告警 → 确认告警 → 生成 iTop 工单 → 3D 变色」。
- **验收**：全链路无阻断；`ops_oper_log` 有操作记录；告警事件链完整。

## P1：真实采集与网络/动环深化

### 步骤 1.1 SNMP 适配器

- 新增 `net-snmp` 依赖并同步 `Dockerfile` 运行时安装行。
- 支持 v2c/v3、批量 OID、超时与重试、单设备失败隔离。
- 验收：对模拟 SNMP Agent（或 1 台真实交换机）采集系统信息与端口状态成功。

### 步骤 1.2 LLDP 拓扑发现

- 基于 SNMP LLDP-MIB 解析邻居关系，写 `ops_network_link` 与 `ops_topology_rel`。
- 前端 `Topology` 页面接真实数据，G6 渲染避免全量重排。
- 验收：2 台交换机互联可自动生成一条链路，重复发现幂等。

### 步骤 1.3 Modbus 适配器与动环

- 新增 `modbus-serial`，支持 TCP；点位映射来自 `ops_metric_template.point_addr`。
- 处理字节序、寄存器类型、缩放；采集失败熔断。
- 验收：模拟 Modbus 服务（或 1 台 UPS）温湿度/电压点位入库并触发告警。

### 步骤 1.4 容量与趋势

- 基于 rollup 实现存储容量、带宽、动环负载、算力负载统计。
- 提供容量预警规则（阈值 + 预测天数，预测先做线性外推）。
- 验收：容量报表数据与快照聚合一致。

### 步骤 1.5 采集可靠性与离线缓存

- 采集失败重试与退避；进程重启后任务自动恢复。
- 设备离线期间保留最后值并产生 `absence` 告警。
- 验收：断网重启后任务状态正确，恢复后自动续采。

## P2：扩展域、治理联动与交付

### 步骤 2.1 存储/安全/算力适配器

- 统一 HTTP API 适配器 + 各厂商字段映射配置。
- 安全域只做事件汇聚，不做扫描。
- 验收：三类来源各接入 1 个模拟端点，列表与趋势正常。

### 步骤 2.2 运维报表与台账

- 日报、容量报表、故障统计，支持 CSV 导出（复用导出台账的流式写法）。
- 验收：导出文件字段与页面一致，大数据量（≥1 万行）不超时。

### 步骤 2.3 数据治理元数据与血缘上报

- 实现 `server/ops/linkage/dg.js`，按 6.3.3 契约上报。
- 若治理侧缺少外部注册入口，先在治理模块补 `POST /api/governance/v1/metadata/register`，再对接。
- 验收：治理库可见 ops 域元数据；血缘链路「采集任务→指标→告警」可查。

### 步骤 2.4 可选 VictoriaMetrics

- 新增 compose profile `metrics`；`MetricStore` 增加 VM 实现。
- 通过环境变量 `OPS_METRIC_STORE=mysql|vm` 切换，接口不变。
- 验收：同一查询接口在两种实现下结果一致（误差在聚合精度内）。

### 步骤 2.5 集成测试与离线打包

- 覆盖：全链路、告警风暴、权限隔离、大数据量、异常恢复。
- 更新 `docker-compose.yml`、`Dockerfile`、离线打包脚本与部署手册。
- 验收：`docker save` 产物可在离线环境启动并通过健康检查。

---

# 9. 测试策略

| 类型 | 工具 | 范围 |
|---|---|---|
| 单元测试 | Vitest | 适配器解析、告警规则、聚合、指纹去重 |
| 接口测试 | Vitest + fetch | CRUD、鉴权、分页、错误码 |
| DB 集成 | `npm run test:db`（治理）/ 新增 `test:ops` | 迁移、幂等、事务、分区清理 |
| 前端类型 | `npm run tsc` | 页面与服务类型 |
| 手工联调 | 浏览器 | P0 全链路、3D 变色、iTop 工单 |

> 运维库集成测试必须注入 `OPS_DB_*`，并写入独立测试库 `OPS_TEST_DB_NAME`（默认 `itop_ops_test`），**禁止指向生产 `itop_ops`**；CI 中先执行建库授权。

关键用例：

1. 采集：正常、超时、认证失败、设备离线、部分指标失败。
2. 告警：阈值触发、持续时长、去重、静默、升级、确认/清除/关闭。
3. 联动：iTop 不可达重试、工单幂等、3D 状态映射。
4. 权限：`viewer` 只读、按域隔离、越权 403。
5. 数据量：1000 设备 × 20 指标 × 5 分钟，趋势查询 P95 < 2s。

---

# 10. 部署与离线交付（修订）

## 10.1 compose 服务清单

```text
3d-datacenter   # 前端 + API（含治理与运维模块）
itop            # 工单引擎
itop-db         # MySQL 8.0（schema: itop / itop_dg / itop_ops）
victoriametrics # 可选，profile: metrics
```

不新增 `mysql-ops`、`redis`、`data-ops`、`data-gov`。

> 库初始化：`itop_ops` 与 `itop_ops_test` 由 `一键部署.cmd` 创建并授权给 `itop` 用户；`verify-deploy.ps1` 按 `OpsEnabled` 条件校验。已有环境升级时，必须先执行以下 SQL，再启动新版本，否则运维迁移会因权限不足失败：
>
> ```sql
> CREATE DATABASE IF NOT EXISTS `itop_ops` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
> CREATE DATABASE IF NOT EXISTS `itop_ops_test` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
> GRANT ALL PRIVILEGES ON `itop_ops`.* TO 'itop'@'%';
> GRANT ALL PRIVILEGES ON `itop_ops_test`.* TO 'itop'@'%';
> FLUSH PRIVILEGES;
> ```

## 10.2 环境变量

```bash
# 运维库（缺省回退 DG_DB_*）
OPS_DB_HOST=itop-db
OPS_DB_PORT=3306
OPS_DB_NAME=itop_ops
OPS_DB_USER=itop
OPS_DB_PASSWORD=itop_pass
OPS_DB_POOL_SIZE=10
# 集成测试专用库（禁止与生产 OPS_DB_NAME 相同）
OPS_TEST_DB_NAME=itop_ops_test
# 模块总开关与迁移
OPS_ENABLED=true
OPS_SKIP_MIGRATION=0
# 调度
OPS_ENABLE_SCHEDULER=true
OPS_SCHEDULER_INTERVAL_MS=60000
# 告警
OPS_ALERT_SCAN_MS=60000
OPS_ALERT_ESCALATE_MIN=15
# 指标存储与保留
OPS_METRIC_STORE=mysql
OPS_SNAPSHOT_MODE=latest
OPS_SNAPSHOT_RETAIN_DAYS=3
OPS_ROLLUP_5M_RETAIN_DAYS=30
OPS_ROLLUP_1D_RETAIN_DAYS=365
# 凭据主密钥（32 字节 base64；缺失时禁止写入凭据）
OPS_SECRET_KEY=
```

> **接线要求**：以上变量必须同时出现在三处，否则容器内取不到：`.env.example`、`docker-compose.yml` 的 `environment`、`一键部署.cmd` 的 `apply_env` 白名单。典型踩坑是 `OPS_SECRET_KEY` 只在文档里，导致 0.8b 凭据写入永远被拒；`OPS_SNAPSHOT_MODE` 未传入，导致 5.4 的 latest 策略不生效。

## 10.3 打包

```bash
docker save -o bundle.tar 3d-datacenter itop itop-db
# 启用时序库时追加 victoriametrics
```

交付包包含 `bundle.tar`、`docker-compose.yml`、`.env.example`、部署手册、采集配置模板。

---

# 11. 智能体开发规范

## 11.1 通用约束

1. 每次只做一个步骤；先读相关文件再改。
2. 新增后端代码必须放在 `server/ops/`，不得改动治理模块业务逻辑（除挂载点与权限种子）。
3. 所有 SQL 参数化；所有时间使用 `YYYY-MM-DD HH:mm:ss` 字符串写入。
4. 新增依赖必须同步 `Dockerfile`。
5. 前端不得直接请求 iTop，不得在浏览器持有 API Key。
6. 不新增与现有功能重复的页面；先改造存量页面。
7. **不得在运维侧重复同步 iTop 资产**，只读治理库 `dg_asset` 并维护 `ops_asset_ref` 投影。
8. **不得明文存储凭据**；凭据统一走 `ops_credential` + `OPS_SECRET_KEY`。
9. **不得绕过生产启动链路**：`server/ops` 落地时必须同时验证 `mock-server.js` 的迁移与调度、`create-app.js` 的挂载。
10. 告警对象必须带 `object_type` 与 `object_key`，禁止只用 `asset_id` 作为指纹。
11. 页面切换必须遵循 7.2.1 清单，禁止长期双数据源并存。
12. 告警指纹必须用 SHA-256 十六进制（64 字符），禁止直接拼接可能超长的字符串。
13. 新增环境变量必须同时修改 `.env.example`、`docker-compose.yml`、`一键部署.cmd`，并补 `verify-deploy.ps1` 校验。
14. 新增业务表必须按 5.2.1 自然键矩阵定义唯一键，禁止只靠自增 `id` 幂等。
15. `OPS_SNAPSHOT_MODE=latest` 时禁止写 `ops_metric_snapshot`，聚合必须走写入路径，不得回读快照表。

## 11.2 修订后的统一 Prompt 模板

```text
背景：在 d:\AIOPS_3D\3d-datacenter 仓库内新增智慧运维模块，必须复用现有技术栈：
React 19 + Umi Max + Ant Design Pro + TypeScript（前端），Express 4 + mysql2（后端），
MySQL 同实例独立 schema itop_ops，进程内调度，Vitest 测试。

禁止：FastAPI、Vue3、Element Plus、ECharts、D3、Redis、独立 mysql-ops 容器、独立前端工程。

范围：六大资源域（设备、动环、存储、网络、安全、算力）+ 公共底座（采集、指标、告警、拓扑、联动、报表）。

硬约束：
1. 资产只读 `itop_dg.dg_asset`（由治理模块同步 iTop），不修改 iTop 主库，不在运维侧重复同步；资产主键用 iTop id/SN。
2. 运维路由挂 /api/ops/v1，统一响应结构与治理模块一致；server/ops 落地后必须同时验证迁移、调度、路由三处接入。
3. 鉴权复用 X-DG-User/X-DG-Role 与 dg_sys_role_perm，新增 ops:* 权限点。
4. 告警生成 iTop 工单；3D 通过 GET /twin/status 拉取状态；告警对象必须含 object_type/object_key。
5. 运维元数据/血缘通过治理公开 API 注册，禁止直写 dg_* 表。
6. 页面改造存量 mock 页面，不新建重复页面；切换完成后删除对应 mock。
7. 凭据不得明文落库，统一走 ops_credential + OPS_SECRET_KEY。
8. 指标存储必须通过 MetricStore 抽象，MySQL 为默认实现，VictoriaMetrics 仅作为可切换实现。

当前步骤：<粘贴本方案第 8 章对应步骤>
请只实现该步骤，输出改动文件清单与验收命令。
```

## 11.3 复杂逻辑处理原则

- SNMP OID、Modbus 点位、LLDP 解析、告警收敛、容量预测：先写骨架与单测，再接真实设备调测。
- 任何"厂商差异"必须落到配置（`config_json`），不写死在代码分支里。
- 3D 联动只提供数据接口，不修改渲染层。

---

# 12. 风险与预案

| 风险 | 影响 | 预案 |
|---|---|---|
| 设备管理网不可达 | 采集全部失败 | 开发前确认容器到设备网段的路由；必要时把采集器部署到管理网侧 |
| 指标写入量过大 | MySQL 压力高、页面变慢 | 快照短保留 + 5 分钟聚合；超过阈值切 VictoriaMetrics（接口不变） |
| 告警风暴 | 通知刷屏、工单泛滥 | 指纹去重 + 静默期 + 升级策略 + 父子收敛（`ops_alert_group`）；单机柜掉电场景做专项压测 |
| 权限双轨 | 越权或体验割裂 | 统一复用治理权限表与身份头；种子显式映射 `admin`，静态矩阵同步补 `ops:*` |
| 厂商 OID/接口差异 | 解析错误、返工 | 全部配置化；先接 1 台试点再批量 |
| 离线包膨胀 | 交付慢 | 默认不打包 VictoriaMetrics；按需 profile |
| 新增依赖未入镜像 | 容器启动失败 | 依赖变更同步 Dockerfile 并在测试镜像验证；Modbus 优先选纯 JS 实现避免原生编译 |
| 凭据主密钥缺失或泄露 | 采集不可用 / 安全事件 | 启动强校验 `OPS_SECRET_KEY`；密钥轮换用 `key_version`；禁止日志输出 |
| 升级环境未授权新库 | 迁移失败、模块不可用 | 部署前执行 10.1 的授权 SQL；自检脚本按 `OPS_ENABLED` 条件校验 `itop_ops` |
| 测试服务误连生产 ops 库 | 测试数据污染生产 | 测试服务使用 `OPS_TEST_DB_NAME`，一键部署同步建库授权 |
| 页面双数据源并存 | 数据口径不一致 | 按 7.2.1 逐页切换并删除 mock，页面标注数据来源 |

---

# 13. 验收清单

- [ ] `itop_ops` schema 已创建并授权（全新环境与升级环境均验证）
- [ ] 集成测试写入 `itop_ops_test`，生产 `itop_ops` 无测试数据
- [ ] 容器重启后运维迁移与调度自动执行，删除 `server/ops` 时服务仍可启动
- [ ] `itop_ops` schema 自动迁移，重复启动幂等，迁移版本含 checksum
- [ ] `/api/ops/v1/health` 正常，统一响应与错误码生效
- [ ] 告警对象含 `object_type`/`object_key`，端口/磁盘级告警互不覆盖
- [ ] 持续时长跨进程重启连续，规则作用域生效，两台设备同规则独立计时
- [ ] `DG_SKIP_MIGRATION=1` 下 `admin`/`engineer` 权限符合预期
- [ ] 凭据接口与日志无敏感字段
- [ ] 指标快照主键含 `collect_time`，分区可创建，`latest` 模式行数恒为 1
- [ ] 指标分区、清理与分层聚合任务生效
- [ ] 已切换页面无 mock 请求残留
- [ ] 采集源/任务/模板 CRUD 与权限控制通过
- [ ] HTTP 适配器完成一轮采集并写入快照与日志
- [ ] 指标查询与 5 分钟聚合结果正确
- [ ] 告警阈值触发、指纹去重、状态机、升级可用
- [ ] 机柜级根告警抑制子告警通知，条件恢复自动清除
- [ ] 告警可生成 iTop 工单且幂等
- [ ] 3D 设备按告警变色并在清除后恢复
- [ ] 六大域页面可从菜单进入并展示真实数据
- [ ] 存量 `AlertCenter`、`Environment`、`Topology` 已切换数据源
- [ ] `npm run tsc`、`npm run test` 通过
- [ ] 离线镜像可在无外网环境启动并通过健康检查
- [ ] 运维元数据与血缘可在治理模块查询
