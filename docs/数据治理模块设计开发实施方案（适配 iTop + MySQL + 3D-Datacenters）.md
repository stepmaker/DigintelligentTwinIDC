# 数据治理模块设计开发实施方案（React + Express + MySQL · 可执行版）

> **文档定位**：本文件是数据治理模块的**唯一实施基线**，供智能体（TraeCode）按阶段执行开发、测试与交付；人工负责业务确认、验收与发布。
> **决策来源**：《数据治理模块改版实施方案（方案A）》。
> **适配底座**：本仓库 `3d-datacenter`（React 19 + Umi Max + Ant Design Pro + Express）、iTop 3.3、MySQL 8.0。
> **核心原则**：不新增基础镜像、不引入第二套前端框架、只读 iTop、治理库独立（`itop_dg`）、离线可一键部署。

---

## 0. 智能体执行协议（先读）

### 0.1 执行顺序

严格按 `S0 → S1 → S2 → S3 → S4 → S5 → S6 → S7` 推进。**上一阶段的验收门禁未全部通过，不得进入下一阶段。**

每个阶段的固定动作：

1. 阅读本阶段“目标 / 前置条件 / 任务清单”。
2. 按任务清单逐项实现，改动范围以“交付物”文件清单为准，禁止顺手重构无关模块。
3. 执行“验收门禁”中的命令，逐条对照预期结果。
4. 执行“测试要求”中的用例，补充或更新自动化测试。
5. 在该阶段最后一项任务完成后，更新 `CHANGELOG.md` 的阶段记录。
6. 输出一份阶段小结：已完成项、验收结果、遗留问题、下一步。

### 0.2 硬性禁止

| 禁止项 | 说明 |
|---|---|
| 引入 FastAPI / Python / SpringBoot | 服务端统一 Node 20 + Express |
| 引入 Vue3 / Element Plus | 前端统一 React 19 + Ant Design Pro |
| 引入 Redis / 消息队列 | 首期用进程内缓存与 60s 轮询调度 |
| 引入 D3 | 血缘图与地图统一用已依赖的 `@antv/g6` |
| 新增独立 `data-gov` 镜像 | 治理服务内嵌 `3d-datacenter` 镜像 |
| 写 iTop 业务库或调用 iTop 写接口 | 只允许 `core/get`、`core/check` 只读操作 |
| 修改 `scripts/sync-itop-ci.js` 的既有写入链路 | 工单/资产同步属于存量功能，保持回归 |
| 物理删除标准、审计、脏数据 | 一律逻辑删除或状态标记 |
| 一次性生成全部引擎 | 按 S1–S5 分模块闭环 |
| 在代码中硬编码数据库口令、API Key | 一律走环境变量 |

### 0.3 阶段总览

| 阶段 | 目标 | 主要交付物 | 验收门禁（摘要） |
|---|---|---|---|
| S0 | 治理服务骨架与数据库基础设施 | `server/`、迁移脚本、compose/Dockerfile 改造 | 健康接口 `db: ok`；迁移幂等；存量接口无回归 |
| S1 | 数据标准管理 | 5 张标准表、标准 API、4 个标准页 | 字典/编码/值域/规则可增删改查；重复编码被拒；正则试算正确 |
| S2 | 元数据采集、外部导入与注册 | 采集/导入引擎、数据源、任务、导入记录、标签、3 个元数据页 | 机房/机柜/设备/网络四类数据可采集或导入入库；重复执行与重复导入均不产生重复数据；错误行可下载定位；元数据目录可检索、标签可批量打标 |
| S3 | 台账、变更审计、导出 | 资产归一化表、台账 API、CSV 导出、2 个页面 | 筛选与导出一致；修改标准产生前后快照 |
| S4 | 数据建模与映射 | 3 张建模表、映射校验、3 个页面 | 类型不匹配被拦截；采集按映射落库 |
| S5 | 清洗、质量、血缘 | 清洗/质量/血缘引擎、3 个页面 | 5 类规则可检出脏数据并评分；血缘可上/下游查询 |
| S6 | 数据地图与权限 | 地图检索、角色权限、数据范围、2 个页面 | 角色数据隔离生效；地图可检索并跳血缘 |
| S7 | 联调、测试、离线交付 | 测试报告、离线包、部署文档 | 离线机器一键部署成功且全链路演示通过 |

### 0.4 提交成果规范

- 每阶段产出：源码 + 迁移 SQL + 自动化测试 + `CHANGELOG.md` 记录。
- 提交粒度：一个阶段一个提交，消息格式 `feat(governance): S2 元数据采集、导入与注册`。
- 禁止提交：`node_modules/`、`dist/`、`data/*.json` 运行数据、`.env.local`、任何密钥。
- 阶段完成必须附“验收结果表”（命令 → 实际输出 → 是否通过）。

---

## 1. 方案概述

### 1.1 模块划分

| 子模块 | 包含功能 | 对应阶段 |
|---|---|---|
| **数据标准管理** | 数据字典、编码规范、值域标准、业务规则库 | S1 |
| **数据建模管理** | 实体模型、关系模型、本仓库字段 ↔ iTop CI 字段映射 | S4 |
| **元数据管理** | 数据源、采集、外部导入、注册、标签 | S2 |
| **数据加工治理** | 数据清洗、质量校验、血缘 | S5 |
| **数据服务视图** | 数据地图、资产台账 | S3 / S6 |
| **数据管控审计** | 变更审计、操作日志、权限与数据范围 | S3 / S6 |

### 1.2 模块边界

**负责**：标准定义、模型与映射、元数据采集注册、清洗与质量校验、血缘、台账与地图、变更审计与权限。

**不负责**：资产录入、工单审批（复用 iTop 工单）；3D 渲染与 U 位拖拽（由现有 `Datacenter3D` / `Cabinet3D` 模块负责）。

### 1.3 技术基线（冻结）

| 层 | 选型 | 约束 |
|---|---|---|
| 前端 | React 19 + Ant Design Pro 5 + ProComponents | 复用现有 `/governance` 路由与页面 |
| 后端 | Node 20 + Express 4 | 内嵌现有运行时，不新增镜像 |
| 数据库 | MySQL 8.0，同实例独立 schema `itop_dg` | 复用 `itop-db` 容器 |
| 缓存 | 进程内 Map（TTL） | 不引 Redis |
| 图表 | `@antv/g6` 5.x、`@ant-design/charts` 2.x | 已存在于依赖 |
| 对接 | iTop REST 1.3（只读） | 不写 iTop 库 |
| 交付 | Docker Compose + 离线 tar | 无公网依赖 |

### 1.4 角色分工

| 角色 | 职责 |
|---|---|
| 智能体 | 按阶段实现代码、迁移、测试、文档更新；执行验收命令并报告结果 |
| 人工 | 业务规则确认、iTop 字段口径确认、验收签字、发布与回滚决策 |

---

## 2. 现状基线与改造范围

### 2.1 可复用资产

| 资产 | 位置 | 用法 |
|---|---|---|
| 治理路由与 17 个页面骨架 | `config/routes.ts`（`/governance`）、`src/pages/Admin/Governance/*.tsx` | 保留路由，替换页面实现 |
| Express 运行时 | `scripts/mock-server.js`、`Dockerfile` 运行时阶段 | 抽取 `server/create-app.js` 后挂载治理路由 |
| iTop REST 封装 | `src/services/workorder/itopClient.ts`、`scripts/sync-itop-ci.js` | 抽取服务端只读客户端 |
| iTop 扩展字段 | `docker/itop/extensions/dc3d-ext/datamodel.dc3d-ext.xml` | 映射基线：`external_id`、`dc_external_id`、`cabinet_external_id` |
| 资产模型与接口 | `types/idc.d.ts`、`src/services/idc/*`、`/api/idc/{datacenters,cabinets,devices}` | 归一化与一致性校验的数据源 |
| 权限模型 | `src/services/admin/constants.ts`、`src/access.ts` | 扩展治理权限点 |
| 图表能力 | `@antv/g6`、`@ant-design/charts` | 血缘图、质量趋势、地图 |
| 离线交付链路 | `docker-compose.yml`、`offline/`、`一键部署.cmd` | 增量扩展 |

### 2.2 必须新建

1. `server/create-app.js`、`server/dev-api.js`、`server/governance/**`。
2. MySQL 客户端 `mysql2` 与连接池、迁移器、DDL。
3. `/api/governance/v1/**` 全部治理接口。
4. `src/services/governance/**` 与 17 个页面的真实实现。
5. 治理权限点与数据范围过滤。
6. 采集与导入/映射/清洗/质量/血缘五个引擎。

### 2.3 存量接口回归红线

以下能力在任一阶段不得退化：工单列表/详情/流转、`/api/itop` 代理、资产（机房/机柜/设备）接口、审计日志、`/healthz`、离线一键部署。

---

## 3. 总体架构

### 3.1 运行架构

```text
浏览器（React 19 + Ant Design Pro）
  /governance/* 17 页 → src/services/governance/*
        │ 同源 /api/governance/v1/**
        ▼
Express（3d-datacenter 容器 :8000）
  ├─ /api/governance/v1/**   治理 API（新增）
  ├─ /api/**                 存量 mock 路由（不变）
  ├─ /api/itop               iTop REST 反向代理（不变）
  ├─ /healthz                存活检查（不变）
  └─ /                       dist 静态资源（不变）
        │ mysql2 连接池                    │ HTTP 只读
        ▼                                   ▼
MySQL 8.0（itop-db）                 iTop 3.3（itop:80）
  ├─ itop（业务库，只读）              Rack / Server / NetworkDevice
  └─ itop_dg（治理库，读写）           含 dc3d-ext 扩展字段
```

### 3.2 请求路径

- 开发：`npm start`（:8000）→ Umi 代理 `/api/` → `server/dev-api.js`（:8008），与 `config/proxy.ts` 一致。
- 生产：浏览器 → `3d-datacenter:8000` 同源直连。

### 3.3 数据流

```text
iTop（只读） ──采集──┐
                     ├──▶ 元数据池/资产归一化 ──清洗──▶ 质量校验 ──▶ 台账/地图
CSV 模板 ──外部导入──┘          │                    │
                                └── 采集/导入日志、行级错误、血缘 ◀──┘
标准（字典/编码/值域/规则）── 采集、导入、清洗与质量共同引用
所有写操作 ──▶ 变更审计（前后快照）+ 操作日志
```

---

## 4. 数据模型设计

### 4.1 规范

- schema：`itop_dg`，`utf8mb4 / utf8mb4_unicode_ci`。
- 主键：`id BIGINT UNSIGNED AUTO_INCREMENT`。
- 审计字段：`create_time`、`update_time`、`create_by`、`update_by`、`deleted`。
- 时间由应用层写入（`Asia/Shanghai`），不依赖数据库默认值。
- 枚举存编码字符串；展示名由字典或前端映射。
- 所有 DDL 必须写入 `server/governance/sql/`，本文第 4.4 节为权威版本。

### 4.2 表清单

| 分组 | 表 | 阶段 |
|---|---|---|
| 运维 | `dg_schema_version` | S0 |
| 标准 | `dg_data_dict`、`dg_dict_item`、`dg_code_spec`、`dg_value_range`、`dg_business_rule` | S1 |
| 元数据 | `dg_metadata_source`、`dg_metadata`、`dg_metadata_col`、`dg_collect_task`、`dg_collect_log`、`dg_import_task`、`dg_import_error`、`dg_tag`、`dg_tag_rel` | S2 |
| 资产 | `dg_asset` | S3 |
| 审计 | `dg_change_record`、`dg_operation_log` | S3 |
| 建模 | `dg_entity_model`、`dg_relation_model`、`dg_model_mapping` | S4 |
| 加工 | `dg_clean_job`、`dg_clean_rule`、`dg_quality_job`、`dg_quality_result`、`dg_lineage` | S5 |
| 权限 | `dg_sys_role`、`dg_sys_permission`、`dg_sys_role_perm`、`dg_user_scope` | S6 |
| 视图 | `dg_asset_ledger`（快照，可选） | S6 |

### 4.3 核心关系

- `dg_data_dict 1—N dg_dict_item`
- `dg_metadata_source 1—N dg_collect_task 1—N dg_collect_log`
- `dg_metadata_source 1—N dg_import_task 1—N dg_import_error`（导入归属 `source_id`，文件导入绑定本地数据源，未绑定时使用内置 `local_import`）
- `dg_metadata_source 1—N dg_metadata 1—N dg_metadata_col`
- `dg_metadata N—N dg_tag`（经 `dg_tag_rel`）
- `dg_asset` 由采集或外部导入归一化生成，两条通道共用唯一键 `(entity_type, external_id)`
- `dg_quality_job 1—N dg_quality_result`，结果引用 `dg_asset.id`
- `dg_lineage` 记录 `(batch_id, upstream_type, upstream_id, downstream_type, downstream_id)`

### 4.4 DDL（权威版本，S0 落 `server/governance/sql/001_init.sql`）

> 增量迁移：已初始化的库通过 `server/governance/sql/009_import.sql` 落 `dg_import_task`、`dg_import_error` 与内置数据源 `local_import`；脚本幂等，建表语句与本节保持一致。

```sql
-- 迁移版本
CREATE TABLE IF NOT EXISTS dg_schema_version (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  version VARCHAR(64) NOT NULL,
  script_name VARCHAR(255) NOT NULL,
  applied_time DATETIME NOT NULL,
  UNIQUE KEY uk_version (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='迁移版本';

-- ========== S1 数据标准 ==========
CREATE TABLE IF NOT EXISTS dg_data_dict (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  domain_code VARCHAR(64) NOT NULL COMMENT 'datacenter/cabinet/device/network/power',
  dict_code VARCHAR(64) NOT NULL,
  dict_name VARCHAR(128) NOT NULL,
  status TINYINT NOT NULL DEFAULT 1,
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_domain_code (domain_code, dict_code, deleted),
  KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据字典';

CREATE TABLE IF NOT EXISTS dg_dict_item (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dict_id BIGINT UNSIGNED NOT NULL,
  item_value VARCHAR(128) NOT NULL,
  item_label VARCHAR(128) NOT NULL,
  sort_no INT NOT NULL DEFAULT 0,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_dict_value (dict_id, item_value, deleted),
  KEY idx_dict (dict_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='字典项';

CREATE TABLE IF NOT EXISTS dg_code_spec (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  spec_code VARCHAR(64) NOT NULL,
  spec_name VARCHAR(128) NOT NULL,
  target_entity VARCHAR(64) NOT NULL COMMENT 'datacenter/cabinet/device/ip/sn',
  target_field VARCHAR(64) NOT NULL,
  regex VARCHAR(512) NOT NULL,
  prefix VARCHAR(32) NULL,
  min_len INT NULL, max_len INT NULL,
  example VARCHAR(128) NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_spec_code (spec_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='编码规范';

CREATE TABLE IF NOT EXISTS dg_value_range (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  range_code VARCHAR(64) NOT NULL,
  range_name VARCHAR(128) NOT NULL,
  target_entity VARCHAR(64) NOT NULL,
  target_field VARCHAR(64) NOT NULL,
  range_type VARCHAR(16) NOT NULL COMMENT 'enum/number/date',
  enum_values JSON NULL,
  min_value DECIMAL(20,4) NULL,
  max_value DECIMAL(20,4) NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_range_code (range_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='值域标准';

CREATE TABLE IF NOT EXISTS dg_business_rule (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rule_code VARCHAR(64) NOT NULL,
  rule_name VARCHAR(128) NOT NULL,
  rule_type VARCHAR(32) NOT NULL COMMENT 'required/unique/range/regex/cross_source',
  target_entity VARCHAR(64) NOT NULL,
  rule_config JSON NOT NULL COMMENT '类型参数，见 7.4',
  weight DECIMAL(5,2) NOT NULL DEFAULT 1.00,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_rule_code (rule_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='业务规则库';

-- ========== S2 元数据 ==========
CREATE TABLE IF NOT EXISTS dg_metadata_source (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source_code VARCHAR(64) NOT NULL,
  source_name VARCHAR(128) NOT NULL,
  source_type VARCHAR(32) NOT NULL COMMENT 'itop/local',
  base_url VARCHAR(512) NULL,
  auth_user VARCHAR(128) NULL,
  auth_secret_env VARCHAR(64) NULL COMMENT '密钥所在环境变量名，禁止存明文',
  status TINYINT NOT NULL DEFAULT 1,
  last_test_time DATETIME NULL,
  last_test_result VARCHAR(32) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_source_code (source_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据源配置';

CREATE TABLE IF NOT EXISTS dg_metadata (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  source_id BIGINT UNSIGNED NOT NULL,
  entity_code VARCHAR(64) NOT NULL COMMENT 'datacenter/cabinet/server/network_device',
  entity_name VARCHAR(128) NOT NULL,
  itop_class VARCHAR(64) NULL COMMENT 'Rack/Server/NetworkDevice',
  owner VARCHAR(64) NULL,
  quality_score DECIMAL(5,2) NULL,
  last_sync_time DATETIME NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_source_entity (source_id, entity_code, deleted),
  KEY idx_itop_class (itop_class)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='元数据主表';

CREATE TABLE IF NOT EXISTS dg_metadata_col (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  metadata_id BIGINT UNSIGNED NOT NULL,
  col_code VARCHAR(64) NOT NULL,
  col_name VARCHAR(128) NOT NULL,
  data_type VARCHAR(32) NOT NULL,
  length INT NULL,
  nullable TINYINT NOT NULL DEFAULT 1,
  is_unique TINYINT NOT NULL DEFAULT 0,
  is_pk TINYINT NOT NULL DEFAULT 0,
  remark VARCHAR(512) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_meta_col (metadata_id, col_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='元数据字段';

CREATE TABLE IF NOT EXISTS dg_collect_task (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  task_code VARCHAR(64) NOT NULL,
  task_name VARCHAR(128) NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  target_classes VARCHAR(255) NOT NULL COMMENT 'Rack,Server,NetworkDevice',
  collect_mode VARCHAR(16) NOT NULL DEFAULT 'incremental' COMMENT 'full/incremental',
  cron_expr VARCHAR(64) NULL COMMENT '预留，首期按 interval_min',
  interval_min INT NOT NULL DEFAULT 60,
  status TINYINT NOT NULL DEFAULT 0 COMMENT '0停用 1启用',
  last_run_at DATETIME NULL,
  next_run_at DATETIME NULL,
  last_status VARCHAR(16) NULL COMMENT 'pending/running/success/failed',
  last_error VARCHAR(1024) NULL,
  watermark_json JSON NULL COMMENT '{"class":"Rack","lastMaxId":123}',
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_task_code (task_code, deleted),
  KEY idx_schedule (status, next_run_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集任务';

CREATE TABLE IF NOT EXISTS dg_collect_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  task_id BIGINT UNSIGNED NOT NULL,
  batch_id VARCHAR(64) NOT NULL,
  trigger_type VARCHAR(16) NOT NULL COMMENT 'manual/schedule',
  run_status VARCHAR(16) NOT NULL COMMENT 'running/success/failed',
  total_count INT NOT NULL DEFAULT 0,
  success_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  cost_ms INT NULL,
  error_message VARCHAR(1024) NULL,
  start_time DATETIME NOT NULL,
  end_time DATETIME NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  KEY idx_task_time (task_id, start_time),
  KEY idx_batch (batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='采集日志';

CREATE TABLE IF NOT EXISTS dg_import_task (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  import_code VARCHAR(64) NOT NULL COMMENT '导入批次编码 IMPyyyyMMddHHmmss+序号',
  entity_code VARCHAR(64) NOT NULL COMMENT 'datacenter/cabinet/server/network_device',
  source_id BIGINT UNSIGNED NOT NULL COMMENT '归属数据源；未绑定 sourceId 时固定为 local_import',
  import_mode VARCHAR(16) NOT NULL DEFAULT 'upsert' COMMENT 'insert_only/upsert',
  file_name VARCHAR(255) NOT NULL,
  file_size INT NOT NULL DEFAULT 0 COMMENT '字节数，上限 DG_IMPORT_MAX_SIZE_MB',
  file_content MEDIUMTEXT NOT NULL COMMENT '原始 CSV 文本，执行阶段复用',
  file_md5 CHAR(32) NOT NULL COMMENT '文件指纹，用于重复导入提示',
  template_version VARCHAR(16) NOT NULL DEFAULT 'v1',
  total_count INT NOT NULL DEFAULT 0,
  valid_count INT NOT NULL DEFAULT 0,
  invalid_count INT NOT NULL DEFAULT 0,
  insert_count INT NOT NULL DEFAULT 0,
  update_count INT NOT NULL DEFAULT 0,
  skip_count INT NOT NULL DEFAULT 0,
  run_status VARCHAR(16) NOT NULL DEFAULT 'validated' COMMENT 'validated/invalid/importing/success/partial/failed',
  error_summary VARCHAR(1024) NULL,
  batch_id VARCHAR(64) NULL COMMENT '写入 dg_lineage 的批次号',
  operator VARCHAR(64) NOT NULL,
  start_time DATETIME NULL,
  end_time DATETIME NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_import_code (import_code, deleted),
  KEY idx_entity_time (entity_code, create_time),
  KEY idx_md5 (file_md5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='外部导入任务';

CREATE TABLE IF NOT EXISTS dg_import_error (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  import_id BIGINT UNSIGNED NOT NULL,
  row_no INT NOT NULL COMMENT 'CSV 行号（表头为第 1 行，数据从第 2 行开始）',
  field_name VARCHAR(64) NULL,
  cell_value VARCHAR(512) NULL,
  error_code VARCHAR(32) NOT NULL COMMENT 'IMP_* 见 7.1.2',
  error_message VARCHAR(512) NOT NULL,
  create_time DATETIME NOT NULL,
  KEY idx_import_row (import_id, row_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='外部导入行级错误';

CREATE TABLE IF NOT EXISTS dg_tag (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tag_code VARCHAR(64) NOT NULL,
  tag_name VARCHAR(128) NOT NULL,
  tag_group VARCHAR(64) NULL,
  color VARCHAR(16) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_tag_code (tag_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='标签';

CREATE TABLE IF NOT EXISTS dg_tag_rel (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  tag_id BIGINT UNSIGNED NOT NULL,
  metadata_id BIGINT UNSIGNED NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_tag_meta (tag_id, metadata_id),
  KEY idx_meta (metadata_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='标签关联';

-- ========== S3 资产与审计 ==========
CREATE TABLE IF NOT EXISTS dg_asset (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  entity_type VARCHAR(32) NOT NULL COMMENT 'datacenter/cabinet/device',
  external_id VARCHAR(128) NOT NULL COMMENT '源系统主键',
  itop_class VARCHAR(64) NULL,
  asset_code VARCHAR(128) NULL,
  asset_name VARCHAR(255) NULL,
  serial_number VARCHAR(128) NULL,
  management_ip VARCHAR(64) NULL,
  datacenter_code VARCHAR(64) NULL,
  cabinet_code VARCHAR(64) NULL,
  u_start INT NULL,
  u_end INT NULL,
  status VARCHAR(32) NULL,
  owner VARCHAR(64) NULL,
  quality_status VARCHAR(16) NOT NULL DEFAULT 'unchecked' COMMENT 'unchecked/pass/warn/fail',
  raw_json JSON NULL COMMENT '采集原始快照，脏数据留痕',
  last_sync_time DATETIME NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_entity_external (entity_type, external_id, deleted),
  KEY idx_ledger (entity_type, datacenter_code, cabinet_code),
  KEY idx_ip (management_ip),
  KEY idx_quality (quality_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='资产归一化表';

CREATE TABLE IF NOT EXISTS dg_change_record (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  biz_type VARCHAR(32) NOT NULL COMMENT 'dict/code_spec/rule/mapping/clean_rule',
  biz_id BIGINT UNSIGNED NOT NULL,
  change_type VARCHAR(16) NOT NULL COMMENT 'create/update/delete/enable/disable',
  before_json JSON NULL,
  after_json JSON NULL,
  operator VARCHAR(64) NOT NULL,
  operate_time DATETIME NOT NULL,
  remark VARCHAR(512) NULL,
  KEY idx_biz (biz_type, biz_id),
  KEY idx_time (operate_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='变更审计';

CREATE TABLE IF NOT EXISTS dg_operation_log (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  operator VARCHAR(64) NOT NULL,
  role_code VARCHAR(32) NULL,
  action VARCHAR(64) NOT NULL COMMENT 'view/export/collect/import/run/clean/quality',
  resource VARCHAR(128) NOT NULL,
  method VARCHAR(8) NOT NULL,
  path VARCHAR(512) NOT NULL,
  result VARCHAR(16) NOT NULL COMMENT 'success/fail',
  error_code VARCHAR(32) NULL,
  ip VARCHAR(64) NULL,
  cost_ms INT NULL,
  request_id VARCHAR(64) NULL,
  create_time DATETIME NOT NULL,
  KEY idx_time (create_time),
  KEY idx_operator (operator),
  KEY idx_action (action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='操作日志';

-- ========== S4 建模映射 ==========
CREATE TABLE IF NOT EXISTS dg_entity_model (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  entity_code VARCHAR(64) NOT NULL,
  entity_name VARCHAR(128) NOT NULL,
  itop_class VARCHAR(64) NULL,
  description VARCHAR(512) NULL,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_entity_code (entity_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='实体模型';

CREATE TABLE IF NOT EXISTS dg_relation_model (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  relation_code VARCHAR(64) NOT NULL,
  relation_name VARCHAR(128) NOT NULL,
  parent_entity VARCHAR(64) NOT NULL,
  child_entity VARCHAR(64) NOT NULL,
  relation_type VARCHAR(16) NOT NULL DEFAULT 'contains',
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_relation_code (relation_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='关系模型';

CREATE TABLE IF NOT EXISTS dg_model_mapping (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  entity_code VARCHAR(64) NOT NULL,
  local_field VARCHAR(64) NOT NULL,
  itop_class VARCHAR(64) NOT NULL,
  itop_field VARCHAR(64) NOT NULL,
  data_type VARCHAR(32) NOT NULL,
  required TINYINT NOT NULL DEFAULT 0,
  transform VARCHAR(32) NULL COMMENT 'trim/upper/lower/none',
  version INT NOT NULL DEFAULT 1,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_mapping (entity_code, local_field, itop_class, itop_field, version, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='字段映射';

-- ========== S5 加工治理 ==========
CREATE TABLE IF NOT EXISTS dg_clean_job (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_code VARCHAR(64) NOT NULL,
  job_name VARCHAR(128) NOT NULL,
  entity_code VARCHAR(64) NOT NULL,
  status TINYINT NOT NULL DEFAULT 0,
  interval_min INT NOT NULL DEFAULT 0 COMMENT '0 表示仅手动',
  last_run_at DATETIME NULL,
  next_run_at DATETIME NULL,
  last_status VARCHAR(16) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_job_code (job_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清洗任务';

CREATE TABLE IF NOT EXISTS dg_clean_rule (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_id BIGINT UNSIGNED NOT NULL,
  rule_type VARCHAR(32) NOT NULL COMMENT 'trim/upper/lower/ip_normalize/default_value/regex_replace/enum_map',
  target_field VARCHAR(64) NOT NULL,
  params_json JSON NULL,
  sort_no INT NOT NULL DEFAULT 0,
  status TINYINT NOT NULL DEFAULT 1,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  KEY idx_job (job_id, sort_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='清洗规则';

CREATE TABLE IF NOT EXISTS dg_quality_job (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_code VARCHAR(64) NOT NULL,
  job_name VARCHAR(128) NOT NULL,
  entity_code VARCHAR(64) NOT NULL,
  rule_ids JSON NOT NULL COMMENT '引用的 dg_business_rule.id',
  status TINYINT NOT NULL DEFAULT 0,
  interval_min INT NOT NULL DEFAULT 0,
  last_run_at DATETIME NULL,
  next_run_at DATETIME NULL,
  last_status VARCHAR(16) NULL,
  last_score DECIMAL(5,2) NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  create_by VARCHAR(64) NOT NULL DEFAULT 'system', update_by VARCHAR(64) NOT NULL DEFAULT 'system',
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_qjob_code (job_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='质量任务';

CREATE TABLE IF NOT EXISTS dg_quality_result (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_id BIGINT UNSIGNED NOT NULL,
  batch_id VARCHAR(64) NOT NULL,
  entity_code VARCHAR(64) NOT NULL,
  total_count INT NOT NULL DEFAULT 0,
  pass_count INT NOT NULL DEFAULT 0,
  fail_count INT NOT NULL DEFAULT 0,
  score DECIMAL(5,2) NOT NULL DEFAULT 100.00,
  issues_json JSON NULL COMMENT '违规明细，脏数据留痕',
  start_time DATETIME NOT NULL,
  end_time DATETIME NULL,
  create_time DATETIME NOT NULL,
  KEY idx_job_time (job_id, start_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='质量结果';

CREATE TABLE IF NOT EXISTS dg_lineage (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  batch_id VARCHAR(64) NOT NULL,
  job_type VARCHAR(32) NOT NULL COMMENT 'collect/import/clean/quality/ledger',
  upstream_type VARCHAR(32) NOT NULL,
  upstream_id VARCHAR(128) NOT NULL,
  downstream_type VARCHAR(32) NOT NULL,
  downstream_id VARCHAR(128) NOT NULL,
  create_time DATETIME NOT NULL,
  KEY idx_batch (batch_id),
  KEY idx_up (upstream_type, upstream_id),
  KEY idx_down (downstream_type, downstream_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据血缘';

-- ========== S6 权限与视图 ==========
CREATE TABLE IF NOT EXISTS dg_sys_role (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_code VARCHAR(32) NOT NULL,
  role_name VARCHAR(64) NOT NULL,
  create_time DATETIME NOT NULL, update_time DATETIME NOT NULL,
  deleted TINYINT NOT NULL DEFAULT 0,
  UNIQUE KEY uk_role_code (role_code, deleted)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='治理角色';

CREATE TABLE IF NOT EXISTS dg_sys_permission (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  perm_code VARCHAR(64) NOT NULL,
  perm_name VARCHAR(128) NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_perm_code (perm_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='治理权限点';

CREATE TABLE IF NOT EXISTS dg_sys_role_perm (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_id BIGINT UNSIGNED NOT NULL,
  perm_id BIGINT UNSIGNED NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_role_perm (role_id, perm_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='角色权限';

CREATE TABLE IF NOT EXISTS dg_user_scope (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL,
  scope_type VARCHAR(32) NOT NULL COMMENT 'datacenter/source',
  scope_value VARCHAR(128) NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_user_scope (username, scope_type, scope_value)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='数据范围';

CREATE TABLE IF NOT EXISTS dg_asset_ledger (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  snapshot_date DATE NOT NULL,
  entity_type VARCHAR(32) NOT NULL,
  external_id VARCHAR(128) NOT NULL,
  payload_json JSON NOT NULL,
  create_time DATETIME NOT NULL,
  UNIQUE KEY uk_snapshot (snapshot_date, entity_type, external_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='台账快照（可选）';
```

---

## 5. API 契约

### 5.1 统一约定

- 前缀：`/api/governance/v1`。
- 请求头：`Content-Type: application/json`；过渡期身份头 `X-DG-User`、`X-DG-Role`。
- 成功：`{ "success": true, "data": ..., "traceId": "..." }`
- 失败：`{ "success": false, "errorCode": "DG-4002", "errorMessage": "编码已存在", "traceId": "..." }`
- 分页：入参 `page`（默认 1）、`pageSize`（默认 20，上限 200）；出参 `{ list, total, page, pageSize }`。

### 5.2 错误码

| 错误码 | HTTP | 含义 |
|---|---|---|
| `DG-4001` | 400 | 参数校验失败 |
| `DG-4002` | 409 | 唯一冲突（编码/名称重复） |
| `DG-4003` | 400 | 状态不允许（停用后不可执行等） |
| `DG-4010` | 401 | 未提供身份 |
| `DG-4030` | 403 | 无权限或超出数据范围 |
| `DG-4040` | 404 | 资源不存在 |
| `DG-4090` | 409 | 任务正在执行，禁止重入 |
| `DG-5000` | 500 | 服务端异常 |
| `DG-5001` | 500 | 数据库异常 |
| `DG-5020` | 502 | iTop 不可达 |
| `DG-5021` | 502 | iTop 返回结构异常 |

> 外部导入的行级校验错误使用 `IMP_*` 错误码，随 `dg_import_error` 与错误报告返回，不改变 HTTP 状态；文件级失败（超限、编码、表头）仍返回 `DG-4001`。

### 5.3 端点清单

| 阶段 | 方法 | 路径 | 说明 | 权限点 |
|---|---|---|---|---|
| S0 | GET | `/health` | 服务与数据库健康 | 公开 |
| S1 | GET/POST | `/dicts` | 字典分页/新增 | read/write |
| S1 | PUT/DELETE | `/dicts/{id}` | 修改/逻辑删除 | write |
| S1 | GET/POST | `/dicts/{id}/items` | 字典项 | read/write |
| S1 | PUT/DELETE | `/dict-items/{id}` | 字典项修改/删除 | write |
| S1 | GET/POST | `/code-specs` | 编码规范 | read/write |
| S1 | PUT/DELETE | `/code-specs/{id}` | 修改/删除 | write |
| S1 | POST | `/code-specs/validate` | 正则试算 `{regex,value}` | read |
| S1 | GET/POST | `/value-ranges` | 值域 | read/write |
| S1 | PUT/DELETE | `/value-ranges/{id}` | 修改/删除 | write |
| S1 | GET/POST | `/rules` | 业务规则 | read/write |
| S1 | PUT/DELETE | `/rules/{id}` | 修改/删除 | write |
| S1 | POST | `/rules/{id}/test` | 规则试算 | execute |
| S2 | GET/POST | `/sources` | 数据源 | read/write |
| S2 | PUT/DELETE | `/sources/{id}` | 修改/删除 | write |
| S2 | POST | `/sources/{id}/test` | 连通性测试 | execute |
| S2 | GET/POST | `/collect-tasks` | 采集任务 | read/write |
| S2 | PUT/DELETE | `/collect-tasks/{id}` | 修改/删除 | write |
| S2 | POST | `/collect-tasks/{id}/toggle` | 启停 | write |
| S2 | POST | `/collect-tasks/{id}/run` | 手动采集 | execute |
| S2 | GET | `/collect-logs` | 采集日志 | read |
| S2 | GET | `/import-templates` | 导入模板清单（实体、版本、列定义与示例） | read |
| S2 | GET | `/import-templates/{entityCode}/download` | 下载 CSV 模板（UTF-8 BOM） | read |
| S2 | POST | `/imports` | 上传 CSV 并预检（`text/csv` 原始报文，仅写导入记录，不写资产）；可选 `sourceId` 绑定本地数据源 | write |
| S2 | POST | `/imports/{id}/run` | 执行导入（`validated` 或存在有效行的 `invalid`） | execute |
| S2 | GET | `/imports` | 导入记录分页 | read |
| S2 | GET | `/imports/{id}` | 导入详情与统计 | read |
| S2 | GET | `/imports/{id}/errors` | 行级错误分页 | read |
| S2 | GET | `/imports/{id}/error-report` | 下载错误报告 CSV（UTF-8 BOM） | export |
| S2 | GET/POST | `/metadata` | 元数据分页（`sourceId`/`entityCode`/`itopClass`/`keyword`/`tagId`）/ 手动注册 | read/write |
| S2 | GET/PUT/DELETE | `/metadata/{id}` | 元数据详情（含字段与标签）/ 修改 / 逻辑删除 | read/write |
| S2 | GET/POST | `/tags` | 标签分页（`tagGroup`/`keyword`，含 `usageCount`）/ 新建 | read/write |
| S2 | PUT/DELETE | `/tags/{id}` | 修改 / 删除（同步清理关联） | write |
| S2 | POST | `/metadata/{id}/tags` | 绑定标签（单次 ≤500） | write |
| S2 | DELETE | `/metadata/{id}/tags/{tagId}` | 解绑标签 | write |
| S2 | POST | `/tags/batch` | 批量打标（单标签 × ≤500 元数据） | write |
| S2 | POST | `/tags/batch-unbind` | 批量解绑（单标签 × ≤500 元数据，幂等） | write |
| S3 | GET | `/ledger` | 台账分页（多条件） | read |
| S3 | GET | `/ledger/export` | 导出 CSV | export |
| S3 | GET | `/changes` | 变更审计分页 | read |
| S3 | GET | `/changes/{id}` | 变更详情（前后 JSON） | read |
| S3 | GET | `/operation-logs` | 操作日志 | read |
| S4 | GET/POST | `/entities` | 实体模型 | read/write |
| S4 | GET/POST | `/relations` | 关系模型 | read/write |
| S4 | GET/POST | `/mappings` | 字段映射 | read/write |
| S4 | POST | `/mappings/validate` | 映射校验 | execute |
| S5 | GET/POST | `/clean-jobs` | 清洗任务 | read/write |
| S5 | POST | `/clean-jobs/{id}/run` | 执行清洗 | execute |
| S5 | GET/POST | `/quality-jobs` | 质量任务 | read/write |
| S5 | POST | `/quality-jobs/{id}/run` | 执行校验 | execute |
| S5 | GET | `/quality-results` | 结果分页 | read |
| S5 | GET | `/quality-results/{id}` | 结果详情与违规明细 | read |
| S5 | GET | `/lineage` | 血缘查询 `nodeType,nodeId,direction` | read |
| S6 | GET | `/map/search` | 数据地图检索 | read |
| S6 | GET | `/map/{id}` | 地图详情 | read |
| S6 | GET | `/roles` | 角色列表 | read |
| S6 | PUT | `/roles/{id}/permissions` | 角色授权 | write |
| S6 | GET | `/me/permissions` | 当前用户权限点 | 登录 |

### 5.4 请求/响应示例

```json
POST /api/governance/v1/code-specs/validate
{ "regex": "^[A-Z]{2,6}-[A-Z0-9]{2,8}$", "value": "BJ-DC01" }
→ 200 { "success": true, "data": { "matched": true } }
```

```json
GET /api/governance/v1/ledger?entityType=device&datacenterCode=BJ-DC01&page=1&pageSize=20
→ 200 { "success": true, "data": { "list": [ ... ], "total": 128, "page": 1, "pageSize": 20 } }
```

```http
POST /api/governance/v1/imports?entityCode=cabinet&importMode=upsert&fileName=cabinet.csv
Content-Type: text/csv; charset=utf-8

cabinet_code,cabinet_name,datacenter_code,u_height,status,owner
CAB-A001,核心机柜-A01,DC-BJ01,42,normal,ops

→ 200 { "success": true, "data": { "importId": 12, "runStatus": "validated",
        "totalCount": 1, "validCount": 1, "invalidCount": 0 } }
```

### 5.5 鉴权说明（必须写入验收说明）

现状登录为前端 mock 会话，服务端暂无会话。S0–S5 采用 `X-DG-User` / `X-DG-Role` 头 + 服务端权限点校验，**属于过渡方案，可被伪造**。S6 建立治理角色/权限表并支持按用户数据范围过滤；真实会话/JWT 接入列为后续增强项，不在本期范围。

---

## 6. 服务端实现规范

### 6.1 目录结构

```text
server/
├─ create-app.js                 # 组装 API 应用（iTop 代理 + mock 路由 + 治理路由）
├─ dev-api.js                    # 开发入口，监听 8008
├─ governance/
│  ├─ index.js                   # Router 汇总，挂载 /api/governance/v1
│  ├─ config.js                  # 环境变量读取与校验
│  ├─ db.js                      # mysql2 连接池、query/tx、健康检查
│  ├─ migrate.js                 # 迁移执行器
│  ├─ scheduler.js               # 60s 轮询调度
│  ├─ sql/001_init.sql           # 第 4.4 节 DDL
│  ├─ sql/009_import.sql         # S2 导入表与 local_import 数据源（增量）
│  ├─ middleware/{auth,errors,audit,validate}.js
│  ├─ modules/{standard,metadata,import,modeling,processing,service,audit}.js
│  ├─ engines/{collector,importer,mapper,cleaner,quality,lineage}.js
│  └─ itop/client.js             # iTop 只读客户端
└─ __tests__/                    # 服务端单测与接口冒烟
```

### 6.2 应用装配（S0 必做）

1. 新建 `server/create-app.js`，把 `scripts/mock-server.js` 中的 API 装配逻辑迁入，顺序保持：iTop 代理 → mock 路由 → 治理路由 → 404 → 错误处理。
2. `scripts/mock-server.js` 改为：`const app = createApp()` → 追加静态资源与 SPA 回退 → `listen(8000)`。
3. 新建 `server/dev-api.js`：`createApp()` → `listen(8008)`。
4. `package.json` 增加：

```json
"dev:api": "cross-env PORT=8008 node server/dev-api.js"
```

5. 导入路由使用原始报文解析：`express.raw({ type: ['text/csv','text/plain'], limit: '10mb' })`，按 BOM/UTF-8 探测后回退 `gb18030` 解码；不引入 multipart 依赖。

> 依赖说明：`mysql2` 已声明在 `devDependencies`（`^3`）并写入 `yarn.lock`，执行常规依赖安装即可；生产镜像的运行时阶段仍显式安装 mysql2。

> 要求：治理路由必须在 mock 路由之后挂载，避免 mock 中通配路由吞掉 `/api/governance` 请求。

### 6.3 配置项

| 变量 | 默认值 | 说明 |
|---|---|---|
| `DG_DB_HOST` | `itop-db` | 数据库主机 |
| `DG_DB_PORT` | `3306` | |
| `DG_DB_NAME` | `itop_dg` | 治理库 |
| `DG_DB_USER` | `itop` | 复用现有账号 |
| `DG_DB_PASSWORD` | 空 | 与 `ITOP_DB_PWD` 一致 |
| `DG_DB_POOL_SIZE` | `10` | 连接池上限 |
| `DG_ENABLE_SCHEDULER` | `true` | 关闭后仅手动触发 |
| `DG_SCHEDULER_INTERVAL_MS` | `60000` | 调度轮询间隔 |
| `DG_COLLECT_PAGE_SIZE` | `500` | 单次采集条数 |
| `DG_COLLECT_TIMEOUT_MS` | `15000` | iTop 请求超时 |
| `DG_IMPORT_MAX_SIZE_MB` | `10` | 外部导入单文件上限（MB） |
| `DG_IMPORT_MAX_ROWS` | `5000` | 外部导入单批次数据行上限 |
| `DG_IMPORT_BATCH_SIZE` | `500` | 导入写库单事务行数 |
| `ITOP_BASE_URL` | `http://itop:80` | 已有变量 |
| `ITOP_API_USER` | `workorder_api` | 已有变量 |
| `ITOP_API_KEY` | 空 | 已有变量，禁止入库 |

### 6.4 数据访问规范

- `mysql2/promise` 连接池：`waitForConnections=true`、`connectionLimit=DG_DB_POOL_SIZE`、`timezone='+08:00'`、`dateStrings=true`。
- 全部 SQL 参数化；动态排序字段与表名必须走白名单。
- 事务：一次业务写操作内涉及多表时使用 `conn.beginTransaction()`，异常回滚。
- 错误映射：连接/语法错误 → `DG-5001`；唯一键冲突（`ER_DUP_ENTRY`）→ `DG-4002`。
- 启动时校验配置，缺 `DG_DB_PASSWORD` 且非本地开发环境时直接失败并输出明确提示。

### 6.5 迁移器行为

1. 读取 `server/governance/sql/*.sql`，按文件名升序。
2. 查询 `dg_schema_version` 已应用脚本名，跳过已执行项。
3. 未应用脚本在事务内执行并写入版本记录。
4. 任一脚本失败：回滚、打印脚本名与 SQL 错误、进程退出码非 0。
5. 迁移在 `listen` 之前完成，保证接口可用时表结构就绪。

### 6.6 中间件规范

| 中间件 | 行为 |
|---|---|
| `auth.js` | 解析 `X-DG-User`/`X-DG-Role`；缺失返回 `DG-4010`；按路由声明的权限点校验，失败 `DG-4030`；结果挂到 `req.ctx` |
| `validate.js` | 基于字段规则做入参校验，失败 `DG-4001` 并返回字段级错误 |
| `audit.js` | 写操作自动记录 `dg_change_record`（前后快照）；执行/导出记录 `dg_operation_log` |
| `errors.js` | 统一错误包装，生成 `traceId`，避免把堆栈返回给前端 |

### 6.7 调度器规范

- `setInterval(DG_SCHEDULER_INTERVAL_MS)` 扫描 `dg_collect_task` 与 `dg_quality_job` 中 `status=1 AND next_run_at <= NOW()`。
- 防重入：进程内 `Set<taskId>` + 数据库 `last_status='running'` 双重校验；命中返回 `DG-4090`。
- 启动时把遗留 `running` 置为 `failed`，`last_error='interrupted by restart'`；同时把 `dg_import_task` 中遗留 `importing` 置为 `failed`，避免批次永久悬挂。
- 外部导入仅手动触发，不进入调度扫描。
- 单实例部署；若未来多副本，需要数据库行锁，本期不实现。

---

## 7. 关键引擎实现规范

### 7.1 采集与外部导入引擎（S2）

**采集输入**：`dg_metadata_source`（`source_type='itop'`）、`dg_collect_task`。
**导入输入**：CSV 原始报文 + `dg_import_task` 参数；可绑定本地数据源 `sourceId`，未绑定时归属内置数据源 `local_import`。
**只读约束**：仅调用 `core/get` / `core/check`。

流程：

1. 生成 `batch_id`，写 `dg_collect_log(run_status='running')`。
2. 遍历 `target_classes`（`Rack`、`Server`、`NetworkDevice`）。
3. 分页拉取（`DG_COLLECT_PAGE_SIZE`），超时 `DG_COLLECT_TIMEOUT_MS`，失败指数退避重试 3 次。
4. 归一化字段：
   - `Rack`：`external_id`、`dc_external_id`、`name`
   - `Server` / `NetworkDevice`：`external_id`、`cabinet_external_id`、`name`、`serialnumber`
5. 按 `(entity_type, external_id)` upsert `dg_asset`；保留 `raw_json`。
6. 更新 `dg_metadata` 的 `last_sync_time`；首次采集自动注册实体与字段到 `dg_metadata` / `dg_metadata_col`（口径见 7.1.3）。
7. 写 `dg_lineage`：`source → asset`。
8. 更新水位与任务状态；写 `dg_operation_log`。

增量策略（按优先级）：

1. `core/get key = "SELECT Rack WHERE last_update >= '<watermark>'"`（iTop 支持时）。
2. 回退：`SELECT Rack WHERE id > <lastMaxId>`，按 ID 升序分页。
3. 两者都不可用时执行全量并做 upsert 比对，结果写日志标记 `mode=full-fallback`。

**幂等要求**：重复执行同一批次不新增重复行，`success_count` 统计 upsert 数。

#### 7.1.1 采集范围与实体口径（四类）

| 本地实体 `entity_code` | 台账 `entity_type` | iTop class | 主键来源 | 必填字段 | 父级引用 |
|---|---|---|---|---|---|
| `datacenter` | `datacenter` | `Datacenter`（可选） | `external_id`；无扩展字段时回退 `name` | `asset_code`、`asset_name` | — |
| `cabinet` | `cabinet` | `Rack` | `external_id` | `asset_code`、`asset_name`、`datacenter_code` | `datacenter_code → datacenter` |
| `server` | `device` | `Server` | `external_id` | `asset_code`、`asset_name`、`cabinet_code` | `cabinet_code → cabinet`；`datacenter_code` 与机柜一致 |
| `network_device` | `device` | `NetworkDevice` | `external_id` | `asset_code`、`asset_name`、`cabinet_code` | 同 `server` |

1. `entity_code` 取值与 13.6 建模一致；`entity_type` 按 `006_seed_modeling.sql` 口径：`datacenter→datacenter`、`cabinet→cabinet`、`server/network_device→device`。
2. `server` 与 `network_device` 共用 `device` 命名空间，`external_id` 必须全局唯一；导入预检与采集落库均按 `(entity_type, external_id)` 判重，避免互相覆盖。
3. 机房一期不进入采集：`CLASS_META` 保持 `Rack/Server/NetworkDevice`，机房通过外部导入维护；后续如启用 `Datacenter` 采集，无 `external_id` 扩展时以 `name` 兜底，并在 `raw_json._id_source='name'` 标记，避免改名导致主键漂移。
4. `port` / `connection` 不在 S2 采集与导入范围，由 S4 建模与后续批次扩展；S2 只对四类主数据保证完整性。
5. `u_height`、`device_category` 等非 `dg_asset` 基线列写入 `raw_json`，不新增表列。
6. 一期 `CLASS_META` 不新增 `Datacenter`；如后续启用，使用内置映射：`entity_code`/`asset_code` ← `name`，`asset_name` ← `name`，`status` ← `status`，且不写入 13.7 的 22 条基线，避免把 `name` 兜底主键固化为跨源映射。

#### 7.1.2 外部导入引擎（S2）

**定位**：与 iTop 采集并列的入库通道，用于机房初始化、离线台账迁移、iTop 未覆盖的机柜/设备补录；不写 iTop。本地数据源（`source_type='local'`）不做采集，从数据源列表点击「导入数据」进入导入面板，批次与元数据注册归属该数据源；未绑定时归属 `local_import`。

**模板**：`GET /import-templates` 返回列定义（编码、名称、必填、类型、枚举、示例），`GET /import-templates/{entityCode}/download` 下发 CSV（UTF-8 BOM，表头 + 1 行示例）。列名与 `dg_model_mapping.local_field` / `dg_asset` 列保持一致，避免双口径。

| 实体 | 模板列（`*` 必填） |
|---|---|
| `datacenter` | `datacenter_code*`、`datacenter_name*`、`status`、`owner` |
| `cabinet` | `cabinet_code*`、`cabinet_name*`、`datacenter_code*`、`u_height`、`status`、`owner` |
| `server` | `asset_code*`、`asset_name*`、`cabinet_code*`、`datacenter_code`、`serial_number`、`management_ip`、`u_start`、`u_end`、`status`、`owner` |
| `network_device` | 同 `server`，另加 `device_category` |

> 主键映射：`datacenter_code` / `cabinet_code` / `asset_code` → `dg_asset.external_id` 与 `asset_code`；`*_name` → `dg_asset.asset_name`。

**文件与接口约束**

- 仅支持 CSV（RFC 4180）；编码按 UTF-8（含/不含 BOM）探测，失败回退 `gb18030`；单文件 ≤ `DG_IMPORT_MAX_SIZE_MB`，数据行 ≤ `DG_IMPORT_MAX_ROWS`。
- 上传使用 `Content-Type: text/csv` 原始报文，不引入 multipart 依赖；`entityCode`、`importMode`、`fileName`、`force` 走查询参数。
- 两阶段执行：`POST /imports` 只做预检（写 `dg_import_task`/`dg_import_error`，不写 `dg_asset`）；`POST /imports/{id}/run` 允许 `validated` 或存在有效行的 `invalid`（部分成功），按 `DG_IMPORT_BATCH_SIZE` 分批事务写库。原始 CSV 文本存 `file_content`，执行阶段复用并重新校验。
- 状态机：`validated`（预检通过）→ `importing` → `success`；`invalid`（存在有效行）→ `importing` → `partial` / `failed`；全部行无效的 `invalid` 不可执行。同一批次 `importing` 时重入返回 `DG-4090`，已结束批次不可重复执行，需重新上传。

**校验分层**

| 层级 | 规则 | 错误码 | 处理 |
|---|---|---|---|
| 文件级 | 大小、行数、编码、表头缺列/多列、实体非法 | `IMP_FILE_TOO_LARGE` / `IMP_ROW_LIMIT` / `IMP_ENCODING` / `IMP_HEADER` | 整批拒绝，`invalid` |
| 字段级 | 必填、类型、长度、枚举、正则 | `IMP_REQUIRED` / `IMP_TYPE` / `IMP_ENUM` / `IMP_REGEX` | 行级错误 |
| 业务级 | 主键重复、父级不存在、跨级机房不一致、U 位区间、IP 冲突 | `IMP_DUPLICATE_KEY` / `IMP_PARENT_NOT_FOUND` / `IMP_CROSS_LEVEL` / `IMP_U_RANGE` / `IMP_IP_CONFLICT` | 行级错误 |
| 批次内 | 同一文件 `external_id` 重复 | `IMP_DUPLICATE_IN_FILE` | 保留首行，后续行报错 |

- 编码规则直接复用 `dg_code_spec`（`dc_code`、`cabinet_code`、`device_sn`、`management_ip`）；枚举直接复用 `dg_data_dict`（`datacenter_status`、`cabinet_status`、`device_status`、`device_category`）。
- `server` / `network_device` 的 `datacenter_code` 允许留空，执行时按 `cabinet_code` 从已有机柜回填；显式填写但与机柜不一致时记 `IMP_CROSS_LEVEL`。
- U 位仅校验 `1 ≤ u_start ≤ u_end ≤ 60`；跨设备重叠交由 S5 质量规则，不在导入阶段重复实现。

**写入与结果**

- `importMode='upsert'`：命中 `(entity_type, external_id)` 则更新，空单元格不覆盖已有值；`importMode='insert_only'`：已存在则计入 `skip_count`，不更新。
- 采集侧 upsert 对可空字段同样使用 `COALESCE`，保留导入补充的 `datacenter_code`、`u_start`/`u_end`、`status`、`owner` 等富化信息，避免下一次采集清空。
- 统计 `insert_count` / `update_count` / `skip_count` / `invalid_count`，`run_status='partial'` 表示部分成功；错误行不入库，正确行正常提交。
- `file_md5` 与最近一次成功批次相同则提示“疑似重复导入”，需显式 `force=true` 才继续。
- 写 `dg_operation_log(action='import')`；写 `dg_lineage(job_type='import', upstream=import:{id}, downstream=asset:{id})`；首次导入自动注册 `dg_metadata`/`dg_metadata_col`（`source_id` 取批次归属数据源，未绑定 `sourceId` 时取 `local_import`，注册规则见 7.1.3）。
- 错误报告 `GET /imports/{id}/error-report` 输出 `row_no,field_name,cell_value,error_code,error_message`，UTF-8 BOM，可直接用 Excel 定位。
- 安全：CSV 单元格以 `=`、`+`、`-`、`@` 开头时按纯文本写入；错误报告对引号/换行转义，禁止公式注入。

#### 7.1.3 元数据注册（S2）

**定位**：注册是把采集/导入结果写入“元数据目录”（`dg_metadata` + `dg_metadata_col`）的独立步骤，**不等于**资产落库（`dg_asset`）。目录只描述“有哪些实体、各有哪些字段”，供数据地图、建模映射、质量规则与标签引用；不参与资产读写，也不因展示需要反写源系统。

**注册单元与唯一键**

- 实体级：`(source_id, entity_code, deleted)`，同一数据源下同名实体只保留一条有效记录（`uk_source_entity`）。
- 字段级：`(metadata_id, col_code, deleted)`（`uk_meta_col`）。
- 两级均为逻辑删除；`deleted` 参与唯一键，软删后重新注册会生成新行，旧行保留审计痕迹。

**注册入口**

| 入口 | 触发时机 | `entity_code` | `source_id` | 字段来源 |
|---|---|---|---|---|
| iTop 采集 | 采集批次成功 | `Rack→cabinet`、`Server→server`、`NetworkDevice→network_device` | 采集任务 `source_id` | `discoverColumns`：类基线字段 + 样本中出现的其它字段 |
| 外部导入 | 批次执行完成（`success`/`partial`） | 批次 `entity_code`（四类） | 批次 `source_id`；未绑定为 `local_import` | 模板列定义（`ENTITY_TEMPLATES`） |
| 手动注册 | `POST /metadata` | 四类或合规扩展实体编码 | 必填 | 请求 `columns`，允许为空 |

- 机房 `datacenter` 不进入采集，只能通过外部导入或手动注册登记。
- 采集侧注册与 `dg_asset` upsert 在同一事务内；注册失败则该类批次回滚，采集日志记 `failed`。
- 导入侧注册在资产写入完成后执行；注册失败只记告警（`[import] 元数据注册失败`），**不回滚已成功行、不改变批次状态**，下次导入自动补注册。
- 手动注册只写目录，不写 `dg_asset`，用于外部系统/扩展实体的登记。
- 手动注册请求体 `columns` 可选，元素含 `colCode`（必填，小写编码）、`colName`（必填）、`dataType`、`length`、`nullable`、`isUnique`、`isPk`、`remark`；页面首期只登记实体，需要字段清单时通过接口携带 `columns` 注册。

**字段口径**

| 目录列 | 采集 | 导入 | 手动 |
|---|---|---|---|
| `entity_name` | 类基线中文名 | 模板 `entityName` | 入参 |
| `itop_class` | 当前 iTop class | 模板 `itopClass` | 可选 |
| `owner` | 空，后续人工维护 | 空，后续人工维护 | 可选 |
| `last_sync_time` | 本批同步时间 | 本批同步时间 | 空（首次注册不伪造同步时间） |
| `quality_score` | S5 质量任务回写 | S5 质量任务回写 | S5 回写；允许人工修正（0–100） |

- `col_code`：小写编码，与模板列名 / iTop 字段名同名，避免“目录字段”与“映射字段”双口径。
- `data_type`：采集按样本推断 `string/number/boolean/datetime`；导入按模板列 `string/number`。
- `length`：采集取样本最大长度并裁剪到 16–512；导入取模板长度上限；数值型为空。
- `nullable`：采集/导入统一记 1（字段可空性未在源端建模）；手动注册按入参。
- `is_pk` / `is_unique`：导入对 `*_code`、`asset_code` 编码列置 1；采集记 0；手动注册按入参。

**幂等与更新**

- 实体已存在时只刷新 `last_sync_time`、`update_time`，**不覆盖**人工维护的 `owner`、`quality_score`。
- 字段按唯一键 upsert，只刷新 `col_name`、`data_type`、`length` 与更新时间；不因本次样本缺字段而删除历史字段，避免采集波动导致目录抖动。
- 同一批次重复执行（含 `force=true`）只更新时间戳，不新增实体/字段行。
- 重复手动注册同一 `(source_id, entity_code)` 触发唯一键冲突，返回 `DG-4002`。

**检索与维护**

- `GET /metadata` 支持 `sourceId`、`entityCode`、`itopClass`、`keyword`（实体编码/名称）、`tagId` 过滤，分页返回标签摘要与 `columnCount`（有效字段数）。
- `GET /metadata/{id}` 返回实体信息、字段清单与标签。
- `PUT /metadata/{id}` 可维护 `entityName`、`entityCode`、`itopClass`、`owner`、`qualityScore`；修改 `entityCode` 触发唯一键冲突时返回 `DG-4002`。
- `DELETE /metadata/{id}` 软删实体并清理 `dg_tag_rel`，**不删除**已落库的 `dg_asset`。
- 修改 `qualityScore` 需在 0–100 之间，否则 `DG-4001`。

**完整性约束**

1. `entity_code` ∈ 四类实体或符合 `^[a-z][a-z0-9_]{1,63}$` 的扩展实体；四类实体编码与 13.6 建模一致。
2. 导入注册的字段集合覆盖模板全部列；采集注册至少包含类基线字段；手动注册允许字段为空但页面提示“字段未发现”，均不阻断批次。
3. `itop_class` 与实体匹配：`cabinet→Rack`、`server→Server`、`network_device→NetworkDevice`；`datacenter` 可为空。
4. 采集、导入、手动注册三条入口不得产生重复实体；以 `(source_id, entity_code)` 为判重口径。

**权限与审计**

- 查询 `governance:read`；手动注册/编辑/删除 `governance:write`。
- 写操作在事务内记录 `dg_change_record(bizType='metadata')`，含前后快照；采集/导入的自动注册随批次日志留痕，不重复写人工变更记录。

#### 7.1.4 标签管理（S2）

**定位**：标签用于对元数据实体做业务/技术/治理维度的横向归类，是实体级多对多关系，不作用于字段级；标签不参与资产落库，也不影响采集与导入校验。

**数据模型与编码规范**

| 项 | 规则 |
|---|---|
| `tag_code` | `^[a-z][a-z0-9_]{1,63}$`，小写字母开头；同一有效标签内唯一，冲突返回 `DG-4002` |
| `tag_name` | 必填，≤128 字符 |
| `tag_group` | 建议取值 `business`（业务）/`technical`（技术）/`governance`（治理），允许为空 |
| `color` | Ant Design 预设色：`red/orange/gold/green/blue/purple/volcano`，或 `#RGB`/`#RRGGBB` 十六进制色值；非法值返回 `DG-4001` |
| `dg_tag_rel` | `(tag_id, metadata_id)` 唯一；只挂实体，不挂字段 |

**能力与语义**

| 操作 | 接口 | 规则 |
|---|---|---|
| 标签分页 | `GET /tags` | 支持 `tagGroup`、`keyword`；返回 `usageCount`（引用元数据数） |
| 新建 | `POST /tags` | 校验编码/名称；编码重复 `DG-4002` |
| 修改 | `PUT /tags/:id` | `tagCode` 可改但受唯一约束；名称/分组/颜色可改 |
| 删除 | `DELETE /tags/:id` | 软删标签并删除全部 `dg_tag_rel`；列表展示 `usageCount`，确认框提示关联一并移除 |
| 单实体绑定 | `POST /metadata/:id/tags` | `tagIds` 去重；单次 ≤ `TAG_ID_LIMIT=500`；标签全部有效才写入 |
| 单实体解绑 | `DELETE /metadata/:id/tags/:tagId` | 幂等，重复解绑不报错 |
| 批量打标 | `POST /tags/batch` | 单标签 × `metadataIds`（≤500）；元数据全部有效才写入，返回 `bound` |
| 批量解绑 | `POST /tags/batch-unbind` | 单标签 × `metadataIds`（≤500）；按关联实际删除数返回 `unbound`，重复解绑返回 0 |

- 绑定/批量打标使用 `INSERT IGNORE`，同一标签重复绑定不报错、不重复计数。
- 单实体绑定与批量打标为“只增不减”语义；批量解绑按 `tagId + metadataIds` 一次删除，页面取消勾选时也可调用单实体解绑。
- 标签主数据 CRUD 写 `dg_change_record(bizType='tag')`；绑定/解绑以 `dg_tag_rel` 自身为事实记录，不额外写变更快照。
- 单次超过 500 条返回 `DG-4001`，前端按需拆分提交。

**与元数据注册的联动**

- 元数据列表返回 `tags` 数组（`tagCode/tagName/tagGroup/color`），列表可直接展示；`GET /metadata?tagId=` 用 `EXISTS` 过滤。
- 删除元数据时同步清理其全部标签关联；删除标签时同步清理全部元数据关联，避免脏关联。
- 标签筛选与实体编码/数据源/关键字筛选可组合，分页总数按组合条件计算。

**性能约束**

- 关联表以 `uk_tag_meta(tag_id, metadata_id)` 保证写入幂等，以 `idx_meta(metadata_id)` 支撑实体反查。
- `usageCount` 采用相关子查询统计；当前数据规模可接受，关联数超过 10 万时改为定时汇总列。
- 批量打标按 500 一批在应用层循环写入，不做跨请求事务；批量解绑使用单条 `DELETE ... IN`，均保持幂等。

**权限与审计**

- 查询 `governance:read`；新建/修改/删除/绑定/解绑/批量打标均要求 `governance:write`。
- 列表展示标签引用数，删除确认需提示“关联关系一并移除”，降低误删影响。

### 7.2 映射引擎（S4）

- 映射条目：`entity_code + local_field ↔ itop_class + itop_field`，含 `data_type`、`required`、`transform`、`version`。
- 校验项：
  1. `itop_class` 在采集目标内；
  2. 类型兼容（string/int/datetime/boolean）；
  3. 必填映射齐全；
  4. 枚举字段值域一致。
- 保存映射时写 `dg_change_record`，版本号自增。
- 采集落库时按启用映射执行字段转换；未映射字段落 `raw_json`。

### 7.3 清洗引擎（S5）

规则类型与参数：

| 类型 | `params_json` 示例 | 说明 |
|---|---|---|
| `trim` | `{}` | 去首尾空格 |
| `upper` / `lower` | `{}` | 大小写归一 |
| `ip_normalize` | `{}` | 去前导零、校验 IPv4 |
| `default_value` | `{"value":"unknown"}` | 空值填充 |
| `regex_replace` | `{"pattern":"\\s+","replacement":"-"}` | 正则替换 |
| `enum_map` | `{"mapping":{"运行":"online"}}` | 枚举值映射 |

执行：按 `sort_no` 顺序作用于 `dg_asset` 指定字段；变更明细写任务日志与 `dg_lineage`（`asset_clean → asset`）。清洗只更新治理侧 `dg_asset`，**不回写源系统**。

### 7.4 质量引擎（S5）

支持的 5 类规则（`dg_business_rule.rule_type`）：

| 类型 | `rule_config` | 校验逻辑 |
|---|---|---|
| `required` | `{"field":"asset_code"}` | 非空 |
| `unique` | `{"fields":["management_ip"]}` | 治理库内组合唯一 |
| `range` | `{"field":"u_start","min":1,"max":48}` | 数值区间 |
| `regex` | `{"field":"asset_code","specCode":"device_asset_code"}` | 引用编码规范 |
| `cross_source` | `{"localField":"cabinet_code","itopClass":"Rack","itopField":"dc_external_id"}` | 本仓库与 iTop 一致性 |

评分：

```text
score = max(0, 100 - Σ(rule.weight × violation_rate × 100))
violation_rate = 违规条数 / 校验总条数
```

- 逐条结果写 `dg_quality_result.issues_json`：`[{assetId, ruleCode, field, value, message}]`。
- 同步更新 `dg_asset.quality_status`：无违规 `pass`，存在违规 `fail`，规则未覆盖 `unchecked`。
- 质量结果不回写源系统，脏数据永久留痕。

### 7.5 血缘（S5）

- 仅记录任务级链路，不解析 SQL。
- 节点类型：`source`、`import`、`metadata`、`asset`、`clean`、`quality`、`ledger`。
- 查询接口：`GET /lineage?nodeType=asset&nodeId=xxx&direction=up|down&depth=1..3`，使用递归 CTE。
- 前端 G6 展示两层即可，避免大图性能问题。

---

## 8. 前端实现规范

### 8.1 页面改造清单（17 页）

| 阶段 | 页面 | 路径 | 实现要求 |
|---|---|---|---|
| S1 | 数据字典 | `/governance/standard/dict` | 字典列表 + 字典项抽屉；启用/停用；逻辑删除 |
| S1 | 编码规范 | `/governance/standard/coding` | 正则编辑 + 实时试算（调用 validate） |
| S1 | 值域标准 | `/governance/standard/domain` | 枚举编辑器、数值上下限 |
| S1 | 业务规则 | `/governance/standard/rules` | 规则类型选择 + 参数表单 + 试算 |
| S2 | 元数据采集 | `/governance/metadata/collect` | 数据源卡片、连接测试、任务启停、手动执行、日志抽屉；本地数据源提供「导入数据」入口，页内「外部导入」Tab：模板下载 → 上传预检 → 执行 → 错误报告与导入历史 |
| S2 | 元数据注册 | `/governance/metadata/registry` | 元数据分页（数据源/实体编码/iTop 类/关键字/标签筛选 + 标签列 + 字段数 + 最近同步）+ 字段详情抽屉 + 手动注册（可录入字段清单）/编辑/软删 + 详情内标签多选维护 |
| S2 | 标签管理 | `/governance/metadata/tags` | 标签 CRUD（编码/名称/分组/颜色/引用数）+ 分组与关键字筛选 + 批量打标 + 关联元数据抽屉与批量解绑 |
| S3 | 资产台账 | `/governance/service/ledger` | 多条件筛选 + 列配置 + 导出 CSV |
| S3 | 变更审计 | `/governance/audit/change` | 列表 + 前后 JSON Diff |
| S4 | 实体模型 | `/governance/modeling/entity` | CRUD + 状态 |
| S4 | 关系模型 | `/governance/modeling/relation` | CRUD + 父子实体选择 |
| S4 | 模型映射 | `/governance/modeling/mapping` | 左右字段对照 + 校验结果提示 |
| S5 | 清洗任务 | `/governance/processing/cleansing` | 任务 + 规则排序 + 试运行结果 |
| S5 | 质量校验 | `/governance/processing/quality` | 任务、评分、违规明细 |
| S5 | 血缘 | `/governance/processing/lineage` | G6 有向图，上游/下游切换 |
| S6 | 数据地图 | `/governance/service/map` | 检索 + 标签过滤 + 详情抽屉 + 跳血缘 |
| S6 | 权限管理 | `/governance/audit/permissions` | 角色-权限点矩阵 + 数据范围 |

### 8.2 服务层

```text
src/services/governance/
├─ types.ts        # 与 DDL/API 对齐的类型
├─ client.ts       # request 封装：注入 X-DG-User/X-DG-Role，统一错误提示
├─ standard.ts
├─ metadata.ts
├─ modeling.ts
├─ processing.ts
├─ service.ts
└─ audit.ts
```

- 统一使用 `@umijs/max` 的 `request`，禁止页面内 `fetch`。
- 导入上传：`metadata.ts` 读取文件后以 `Content-Type: text/csv` 原始报文提交，非 UTF-8 文件用 `TextDecoder('gb18030')` 转码；模板与错误报告用二进制下载，保留 BOM。
- 列表统一 `ProTable` + `request` 分页；表单统一 `ModalForm`；详情统一 `Drawer`。
- 错误提示：读取 `errorCode`，`DG-4030` 提示无权限，`DG-4090` 提示任务执行中。

### 8.3 权限点

在 `src/services/admin/constants.ts` 增加：

```ts
GOVERNANCE_READ: 'governance:read',
GOVERNANCE_WRITE: 'governance:write',
GOVERNANCE_EXECUTE: 'governance:execute',
GOVERNANCE_EXPORT: 'governance:export',
```

在 `src/access.ts` 增加 `canGovernanceWrite`、`canGovernanceExecute`、`canGovernanceExport`；`/governance` 路由保持 `access: 'canAdmin'`。

### 8.4 可视化与导出

- 血缘图：G6 有向分层布局，节点按类型着色；点击节点加载详情。
- 质量趋势：`@ant-design/charts` Line，按批次展示评分。
- 导出：S3 由服务端生成 CSV（UTF-8 BOM，Excel 可直接打开），文件名 `台账_{yyyyMMddHHmm}.csv`；外部导入同样只支持 CSV，xlsx 列入后续可选增强，不在本期。

---

## 9. 阶段详细任务

### S0 治理服务骨架与数据库基础设施

**目标**：让治理服务能在开发与容器两种环境下启动，数据库表结构就绪，存量功能零回归。

**前置**：无。

**任务清单**

| 编号 | 任务 | 产出 |
|---|---|---|
| T0-1 | 从 `scripts/mock-server.js` 抽取 `server/create-app.js`，保持 iTop 代理与 mock 路由顺序 | `server/create-app.js`、改造后的 `scripts/mock-server.js` |
| T0-2 | 新建治理 Router，先实现 `GET /health` | `server/governance/index.js` |
| T0-3 | 实现配置读取与 `mysql2` 连接池 | `server/governance/config.js`、`db.js` |
| T0-4 | 实现迁移器，落第 4.4 节 DDL 与版本表 | `server/governance/migrate.js`、`sql/001_init.sql` |
| T0-5 | 新增开发入口与 npm 脚本 | `server/dev-api.js`、`package.json` 的 `dev:api` |
| T0-6 | 镜像与编排改造 | `Dockerfile`、`docker-compose.yml`、`一键部署.cmd` |
| T0-7 | 环境变量模板更新 | `.env.example`、`README.md` 的治理说明 |
| T0-8 | 服务端单测骨架 | `server/__tests__/health.test.ts` |

**交付物**：上述文件 + `CHANGELOG.md` 记录。

**验收门禁**

```bash
# 1. 类型与静态检查
npm run tsc
npm run biome:lint

# 2. 启动开发 API
npm run dev:api
curl http://localhost:8008/api/governance/v1/health
# 预期: {"success":true,"data":{"service":"ok","db":"ok"}}

# 3. 存量接口回归（另开终端，确保 mock 路由已注册）
curl http://localhost:8008/api/idc/devices?current=1&pageSize=1
# 预期: 返回原有分页结构，状态 200

# 4. 迁移幂等：重启 dev:api，检查日志无重复建表错误
# 5. 构建通过
npm run build

# 6. 容器编排
docker compose up -d --build
curl http://localhost:8000/api/governance/v1/health
docker compose ps
```

**完成标准**：6 条全部通过；`dg_schema_version` 中存在 `001_init` 记录；`/healthz` 语义不变（存活探针）。

---

### S1 数据标准管理

**目标**：完成标准域 5 张表、对应 API 与 4 个页面，为清洗与质量提供规则来源。

**前置**：S0 通过。

**任务清单**

| 编号 | 任务 | 产出 |
|---|---|---|
| T1-1 | 标准模块 CRUD（字典、字典项、编码规范、值域、规则） | `server/governance/modules/standard.js` |
| T1-2 | 编码正则试算接口 | `POST /code-specs/validate` |
| T1-3 | 规则试算接口（按类型执行单条） | `POST /rules/{id}/test` |
| T1-4 | 写操作接入变更审计 | `middleware/audit.js` + `dg_change_record` |
| T1-5 | 种子数据（第 9.1 节） | `server/governance/sql/002_seed_standard.sql` |
| T1-6 | 前端 4 个标准页 | `src/pages/Admin/Governance/Standard*.tsx` |
| T1-7 | 服务层与类型 | `src/services/governance/{types,client,standard}.ts` |
| T1-8 | 单测 | `server/__tests__/standard.test.ts` |

**验收门禁**

```bash
npm run tsc && npm test
curl -X POST http://localhost:8008/api/governance/v1/dicts \
  -H "Content-Type: application/json" -H "X-DG-User: admin" -H "X-DG-Role: admin" \
  -d '{"domainCode":"device","dictCode":"device_status","dictName":"设备状态"}'
# 预期: success=true，返回 id

# 重复编码
# 同上再执行一次 → 预期 HTTP 409，errorCode=DG-4002

# 正则试算
curl -X POST http://localhost:8008/api/governance/v1/code-specs/validate \
  -H "Content-Type: application/json" -H "X-DG-User: admin" -H "X-DG-Role: admin" \
  -d '{"regex":"^[A-Z]{2,6}-[A-Z0-9]{2,8}$","value":"BJ-DC01"}'
# 预期: data.matched=true
```

**页面验收**：4 个页面可完成新增/编辑/停用/删除；删除后列表不可见但数据库 `deleted=1`；修改后 `dg_change_record` 有前后 JSON。

---

### S2 元数据采集、外部导入与注册

**目标**：完成机房、机柜、服务器、网络设备四类主数据的采集、外部导入、元数据注册与标签；采集与导入共用实体口径、字段口径、校验规则与幂等键。

**前置**：S0、S1 通过；采集通道要求 iTop 可访问且 API 账号有效；导入通道不依赖 iTop。

**任务清单**

| 编号 | 任务 | 产出 |
|---|---|---|
| T2-1 | 数据源 CRUD 与连通性测试 | `modules/metadata.js`、`itop/client.js` |
| T2-2 | 采集任务 CRUD、启停、手动执行 | `engines/collector.js` |
| T2-3 | 采集日志查询 | `dg_collect_log` |
| T2-4 | 元数据自动注册（采集/导入/手动三入口，四类实体 + 字段，幂等 upsert） | `dg_metadata`、`dg_metadata_col`、`modules/metadata.js` |
| T2-5 | 标签 CRUD、绑定/解绑与批量打标（含 `usageCount` 与删除联动） | `dg_tag`、`dg_tag_rel`、`MetadataTags.tsx` |
| T2-6 | 调度器接入采集任务 | `scheduler.js` |
| T2-7 | 前端 3 个元数据页 | `MetadataCollect/Registry/Tags.tsx` |
| T2-8 | 服务层 | `src/services/governance/metadata.ts` |
| T2-9 | 采集单测（含 iTop 响应桩） | `server/__tests__/collector.test.ts` |
| T2-10 | 导入模板定义与下载 | `engines/importer.js`、`GET /import-templates*` |
| T2-11 | 导入预检、执行与错误报告 | `POST /imports`、`POST /imports/{id}/run`、`GET /imports/{id}/error-report` |
| T2-12 | 导入记录与行级错误落库 | `dg_import_task`、`dg_import_error`、`009_import.sql` |
| T2-13 | 采集页「外部导入」流程 | `MetadataCollect.tsx` |
| T2-14 | 导入单测（编码/表头/父级/重复/幂等） | `server/__tests__/importer.test.js` |
| T2-15 | 注册与标签单测（重复编码、重复绑定、删除联动） | `server/__tests__/metadata.test.js` |

**数据范围与字段基线**

| 本地实体 `entity_code` | 台账 `entity_type` | iTop class | 必填字段 | 主要来源 |
|---|---|---|---|---|
| 机房 `datacenter` | `datacenter` | `Datacenter`（可选） | `datacenter_code`、`datacenter_name` | 外部导入为主；采集默认关闭 |
| 机柜 `cabinet` | `cabinet` | `Rack` | `cabinet_code`、`cabinet_name`、`datacenter_code` | iTop 采集 + 外部导入 |
| 服务器 `server` | `device` | `Server` | `asset_code`、`asset_name`、`cabinet_code` | iTop 采集 + 外部导入 |
| 网络设备 `network_device` | `device` | `NetworkDevice` | `asset_code`、`asset_name`、`cabinet_code` | iTop 采集 + 外部导入 |

**外部导入模板（v1）**

| 实体 | 列定义 |
|---|---|
| `datacenter` | `datacenter_code*`、`datacenter_name*`、`status`、`owner` |
| `cabinet` | `cabinet_code*`、`cabinet_name*`、`datacenter_code*`、`u_height`、`status`、`owner` |
| `server` | `asset_code*`、`asset_name*`、`cabinet_code*`、`datacenter_code`、`serial_number`、`management_ip`、`u_start`、`u_end`、`status`、`owner` |
| `network_device` | `asset_code*`、`asset_name*`、`cabinet_code*`、`datacenter_code`、`serial_number`、`management_ip`、`u_start`、`u_end`、`device_category`、`status`、`owner` |

> 模板列名与 `dg_asset` 基线列、`dg_model_mapping.local_field` 一致；`u_height`、`device_category` 写入 `raw_json`。校验分层、错误码与写入策略见 7.1.2。

**元数据注册与标签要求**

1. **注册入口**：采集、外部导入、手动注册三条入口统一走 7.1.3 口径；判重键为 `(source_id, entity_code)`，字段判重键为 `(metadata_id, col_code)`。
2. **归属一致**：采集注册归属采集任务数据源；导入注册归属批次 `source_id`（未绑定为 `local_import`）；手动注册必须显式选择数据源。
3. **幂等**：重复采集、重复导入（含 `force=true`）、重复手动注册均不得新增重复实体或字段；已存在时仅刷新 `last_sync_time`/`update_time`，不覆盖 `owner`、`quality_score`。
4. **字段完整**：导入注册的字段集合覆盖模板全部列；采集注册至少包含类基线字段；手动注册允许字段为空但页面需提示。
5. **失败隔离**：采集侧注册随同批次事务回滚；导入侧注册失败仅告警，不回滚已成功行、不改变批次状态。
6. **标签规范**：`tag_code` 小写编码唯一，`tag_group` 取 `business/technical/governance`，`color` 取预设色；同一标签重复绑定不重复计数。
7. **批量上限**：单次绑定/打标/解绑 ≤500 条（`TAG_ID_LIMIT`），超限返回 `DG-4001`；前端按需拆分。
8. **删除联动**：删除标签清理 `dg_tag_rel`；删除元数据同样清理关联，避免脏数据。
9. **筛选联动**：`GET /metadata?tagId=` 与数据源、实体、关键字筛选可组合，列表返回标签摘要。
10. **手动字段**：手动注册页面支持录入字段清单（`colCode`/`colName`/`dataType`/`length`），后端按 `columns` 写入 `dg_metadata_col`；字段编码需符合小写编码规范。

**一致性与完整性约束**

1. **实体一致**：`entity_code` ∈ `datacenter|cabinet|server|network_device`，与 13.6 建模一致；`server`/`network_device` 落 `entity_type=device`，且 `external_id` 在 `device` 命名空间内全局唯一。
2. **字段一致**：模板列、映射本地字段、`dg_asset` 列三者同名同义；未建列的扩展字段只进 `raw_json`，禁止另起列名。
3. **标准一致**：编码复用 `dg_code_spec`（`dc_code`、`cabinet_code`、`device_sn`、`management_ip`），枚举复用 `dg_data_dict`（`datacenter_status`、`cabinet_status`、`device_status`、`device_category`）。
4. **层级完整**：`datacenter → cabinet → server/network_device` 逐级引用；父级不存在、跨级机房不一致、`cabinet_code` 指向错误机房均按行级错误拦截。
5. **批次完整**：同一文件内 `external_id` 重复只保留首行；`server`/`network_device` 的 `datacenter_code` 可空，执行时按机柜回填，回填失败记 `IMP_PARENT_NOT_FOUND`。
6. **幂等一致**：导入与采集共用 `(entity_type, external_id)` upsert；同文件 `file_md5` 重复时提示，`force=true` 后仍不产生重复行。
7. **状态一致**：采集经 `itop_status` 归一为 `device_status`；导入直接使用治理字典编码，落库后与采集口径相同。

**可操作性要求**

- 采集页新增「外部导入」Tab，固定四步：下载模板 → 上传预检 → 执行 → 查看结果/下载错误报告。
- 预检结果展示 `total/valid/invalid` 与错误行前 20 条；错误报告包含 `row_no`，可直接定位到 Excel 行。
- 导入历史可按实体、状态、时间、操作人筛选；`partial` 批次突出错误数，禁止对已完成批次重复执行。
- 单文件 ≤ 10MB、≤ 5000 行；超限提示拆分文件。上传、执行、报告下载分别要求 `write`、`execute`、`export` 权限。
- 不允许回写 iTop；导入失败不删除已成功行，脏数据通过错误报告留痕。

**验收门禁**

```bash
# 连通性
curl -X POST http://localhost:8008/api/governance/v1/sources/1/test \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: success=true, data.reachable=true

# 手动采集
curl -X POST http://localhost:8008/api/governance/v1/collect-tasks/1/run \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: data.batchId 非空；dg_collect_log 新增 success 记录

# 模板下载：首字节 BOM，表头与模板定义一致
curl -s -D - -o cabinet.csv \
  "http://localhost:8008/api/governance/v1/import-templates/cabinet/download" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: Content-Type text/csv; charset=utf-8；表头含 cabinet_code,datacenter_code

# 上传预检（缺父级/非法枚举样例）
curl -X POST "http://localhost:8008/api/governance/v1/imports?entityCode=cabinet&importMode=upsert&fileName=cabinet.csv" \
  -H "Content-Type: text/csv; charset=utf-8" -H "X-DG-User: admin" -H "X-DG-Role: admin" \
  --data-binary @cabinet.csv
# 预期: data.runStatus=validated|invalid；invalid>0 时 dg_import_error 有 row_no

# 执行导入
curl -X POST "http://localhost:8008/api/governance/v1/imports/{id}/run" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: runStatus=success|partial；insert_count+update_count 与 dg_asset 变化一致

# 错误报告
curl -o import-errors.csv "http://localhost:8008/api/governance/v1/imports/{id}/error-report" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: UTF-8 BOM；含 row_no/field_name/error_code/error_message

# 幂等与权限
# 同一文件再次导入 → 提示疑似重复，force=true 后 dg_asset 总数不翻倍
# viewer 上传 → DG-4030；viewer 下载错误报告 → DG-4030

# 元数据注册：四类实体与字段
curl "http://localhost:8008/api/governance/v1/metadata?page=1&pageSize=20" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: 已导入/采集的实体各 1 条；GET /metadata/{id} 返回 columns 非空

# 手动注册与判重
curl -X POST http://localhost:8008/api/governance/v1/metadata \
  -H "Content-Type: application/json" -H "X-DG-User: admin" -H "X-DG-Role: admin" \
  -d '{"sourceId":1,"entityCode":"custom_entity","entityName":"自定义实体"}'
# 预期: 首次 200；同 sourceId 重复 entityCode → 409 / DG-4002；非法编码 → 400 / DG-4001

# 标签 CRUD 与批量打标
curl -X POST http://localhost:8008/api/governance/v1/tags \
  -H "Content-Type: application/json" -H "X-DG-User: admin" -H "X-DG-Role: admin" \
  -d '{"tagCode":"core_business","tagName":"核心业务","tagGroup":"business","color":"red"}'
curl -X POST http://localhost:8008/api/governance/v1/tags/batch \
  -H "Content-Type: application/json" -H "X-DG-User: admin" -H "X-DG-Role: admin" \
  -d '{"tagId":1,"metadataIds":[1,2,3]}'
# 预期: 重复打标 bound 仍为请求数、usageCount 不重复增长；GET /metadata?tagId=1 命中同批元数据

# 标签筛选与删除联动
curl "http://localhost:8008/api/governance/v1/metadata?tagId=1" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: 仅返回已绑定该标签的元数据；删除标签后 dg_tag_rel 清空、筛选结果为空
```

**完成标准**：四类实体均可通过采集或导入落 `dg_asset`；`dg_metadata` 自动注册 4 类实体与字段；连续两次采集、同一文件二次导入均无重复行；缺必填、父级不存在、枚举越界、批次内重复均可被行级拦截并下载报告；机房→机柜→设备/网络的父子关系在台账可追溯；元数据目录可按数据源/实体/关键字/标签检索，手动注册重复编码被拒；标签可增删改查、绑定/解绑与批量打标，重复绑定不重复计数，删除标签同步清理关联。

---

### S3 台账、变更审计与导出

**目标**：提供可用的资产台账、CSV 导出、变更审计与操作日志。

**前置**：S2 通过。

**任务清单**

| 编号 | 任务 | 产出 |
|---|---|---|
| T3-1 | 台账查询（多条件、分页、排序白名单） | `modules/service.js` |
| T3-2 | CSV 导出（UTF-8 BOM，流式） | `GET /ledger/export` |
| T3-3 | 变更审计查询与详情 | `modules/audit.js` |
| T3-4 | 操作日志中间件与查询 | `middleware/audit.js`、`GET /operation-logs` |
| T3-5 | 前端台账页与变更审计页 | `ServiceLedger.tsx`、`AuditChange.tsx` |
| T3-6 | 服务层 | `src/services/governance/{service,audit}.ts` |
| T3-7 | 单测 | `server/__tests__/ledger.test.ts` |

**验收门禁**

```bash
# 台账筛选
curl "http://localhost:8008/api/governance/v1/ledger?entityType=device&page=1&pageSize=20" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: total 与数据库 count 一致

# 导出
curl -o ledger.csv "http://localhost:8008/api/governance/v1/ledger/export?entityType=device" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: 文件首字节含 BOM；行数 = total + 1（表头）；Excel 打开无乱码

# 变更审计
curl "http://localhost:8008/api/governance/v1/changes?bizType=dict&page=1&pageSize=10" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: 存在 S1 修改记录的 before/after
```

**权限验收**：`X-DG-Role: viewer` 调用导出 → `DG-4030`；操作日志出现一条 `export/fail`。

---

### S4 数据建模与映射

**目标**：建立实体/关系/字段映射，并让采集按映射落库。

**前置**：S2 通过。

**任务清单**

| 编号 | 任务 | 产出 |
|---|---|---|
| T4-1 | 实体、关系 CRUD | `modules/modeling.js` |
| T4-2 | 映射 CRUD 与版本快照 | `dg_model_mapping` + `dg_change_record` |
| T4-3 | 映射校验（类型/必填/值域） | `engines/mapper.js`、`POST /mappings/validate` |
| T4-4 | 采集落库应用映射 | 改造 `collector.js` |
| T4-5 | 前端 3 个建模页 | `Modeling*.tsx` |
| T4-6 | 服务层 | `src/services/governance/modeling.ts` |
| T4-7 | 单测 | `server/__tests__/mapper.test.ts` |

**验收门禁**

```bash
# 非法映射：将 number 字段映射到 string 字段类型不兼容场景 → 预期 DG-4001
curl -X POST http://localhost:8008/api/governance/v1/mappings/validate \
  -H "Content-Type: application/json" -H "X-DG-User: admin" -H "X-DG-Role: admin" \
  -d '{"entityCode":"cabinet","localField":"uHeight","itopClass":"Rack","itopField":"external_id"}'
# 预期: success=false 或 data.valid=false 且含原因列表

# 修改映射后重新采集 → dg_asset 字段值按新映射变化
```

---

### S5 清洗、质量与血缘

**目标**：完成清洗执行、5 类质量规则、评分与血缘查询。

**前置**：S1（规则/编码规范）、S3（`dg_asset`）、S4（映射）通过。

**任务清单**

| 编号 | 任务 | 产出 |
|---|---|---|
| T5-1 | 清洗任务与规则 CRUD | `dg_clean_job`、`dg_clean_rule` |
| T5-2 | 清洗执行引擎 | `engines/cleaner.js`、`POST /clean-jobs/{id}/run` |
| T5-3 | 质量任务 CRUD 与执行 | `engines/quality.js` |
| T5-4 | 5 类规则实现与评分 | `quality.js` |
| T5-5 | 血缘写入与递归查询 | `engines/lineage.js`、`GET /lineage` |
| T5-6 | 前端 3 个加工页 | `Processing*.tsx` |
| T5-7 | 服务层 | `src/services/governance/processing.ts` |
| T5-8 | 单测（规则边界） | `server/__tests__/quality.test.ts` |

**必须覆盖的测试场景**

1. 必填缺失 → 命中 `required`。
2. 同机房内 `management_ip` 重复 → 命中 `unique`。
3. `u_start` 超出 `1..uHeight` 或 `u_end < u_start` → 命中 `range`。
4. `asset_code` 不符合编码规范 → 命中 `regex`。
5. 本仓库机柜 `datacenter_code` 与 iTop `Rack.dc_external_id` 不一致 → 命中 `cross_source`。
6. 全部通过 → `score=100`，`quality_status=pass`。

**验收门禁**

```bash
curl -X POST http://localhost:8008/api/governance/v1/quality-jobs/1/run \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: success=true，返回 score 与 failCount

curl "http://localhost:8008/api/governance/v1/quality-results?jobId=1&page=1&pageSize=10" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: 每条结果含 issues_json 计数

curl "http://localhost:8008/api/governance/v1/lineage?nodeType=asset&nodeId=<id>&direction=up&depth=2" \
  -H "X-DG-User: admin" -H "X-DG-Role: admin"
# 预期: 返回上游链路节点
```

---

### S6 数据地图与权限

**目标**：完成地图检索、角色权限与数据范围过滤。

**前置**：S3、S5 通过。

**任务清单**

| 编号 | 任务 | 产出 |
|---|---|---|
| T6-1 | 地图检索（关键字、标签、实体类型） | `GET /map/search` |
| T6-2 | 地图详情（元数据 + 质量 + 血缘入口） | `GET /map/{id}` |
| T6-3 | 角色/权限点/用户范围 CRUD | `dg_sys_*`、`dg_user_scope` |
| T6-4 | 数据范围过滤接入台账与地图 | `middleware/auth.js` |
| T6-5 | 前端地图页与权限页 | `ServiceMap.tsx`、`AuditPermissions.tsx` |
| T6-6 | 单测（越权） | `server/__tests__/auth.test.ts` |

**验收门禁**

- `viewer` 角色只能看到授权机房的数据；越权查询返回空集而非报错。
- 未授权写接口返回 `DG-4030`。
- 地图按标签过滤结果与台账一致。

---

### S7 联调、测试与离线交付

**目标**：全链路验证、离线一键部署、文档与回滚方案就绪。

**前置**：S0–S6 通过。

**任务清单**

| 编号 | 任务 | 产出 |
|---|---|---|
| T7-1 | 全链路演练：标准 → 采集 → 清洗 → 质量 → 台账 → 地图 → 审计 | 演练记录 |
| T7-2 | 自动化回归：`npm run tsc`、`npm run biome:lint`、`npm test` | 测试结果 |
| T7-3 | 容器构建与健康检查 | 通过 |
| T7-4 | 离线包制作与导出 | `offline/images/3d-datacenter.tar` 更新 |
| T7-5 | 离线机器部署验证 | 部署记录 |
| T7-6 | 升级与回滚演练 | 记录 |
| T7-7 | 文档更新 | `README.md`、`docs/Docker部署指南.md`、`CHANGELOG.md` |

**验收门禁**

```bash
npm run tsc && npm run biome:lint && npm test
docker compose build 3d-datacenter
docker compose up -d
docker compose ps                       # 全部 healthy
curl http://localhost:8000/api/governance/v1/health
```

离线机器按第 11 节执行，全部检查项通过后方可交付。

---

## 10. 测试方案

### 10.1 测试分层

| 层级 | 工具 | 范围 |
|---|---|---|
| 单元测试 | `vitest` | 服务端纯函数（规则评分、映射校验、迁移解析）、前端服务层 |
| 接口测试 | `vitest` + `fetch`（`createApp()` 起服务） | 200/400/401/403/404、分页、导出 |
| 页面自测 | 手工 + 浏览器 | 17 个页面主流程 |
| 集成测试 | Docker Compose | 全链路 + 离线部署 |

### 10.2 必测用例清单

| 编号 | 场景 | 预期 |
|---|---|---|
| TC-01 | 重复字典编码 | 409 / `DG-4002` |
| TC-02 | 非法正则保存 | 400 / `DG-4001` |
| TC-03 | 采集任务重复触发 | 409 / `DG-4090` |
| TC-04 | iTop 不可达 | 502 / `DG-5020`，日志含目标地址 |
| TC-05 | 采集两次 | `dg_asset` 不重复 |
| TC-06 | IP 重复 | 质量命中 `unique` |
| TC-07 | U 位越界/重叠 | 质量命中 `range` |
| TC-08 | 编码不合规 | 质量命中 `regex` |
| TC-09 | iTop 与本仓库机房不一致 | 质量命中 `cross_source` |
| TC-10 | 修改标准 | `dg_change_record` 有前后快照 |
| TC-11 | viewer 调用写接口 | 403 / `DG-4030` |
| TC-12 | 导出 1 万行 | 5 分钟内完成，无乱码 |
| TC-13 | 服务重启 | 迁移幂等，任务状态修复为 failed |
| TC-14 | 存量接口回归 | 工单/资产/审计全部正常 |
| TC-15 | 导入模板下载 | 首字节 BOM，表头与 `/import-templates` 定义一致 |
| TC-16 | 导入缺必填列/多列 | 整批拒绝，`DG-4001`，指出缺失或未知列 |
| TC-17 | 导入父级不存在 | 行级 `IMP_PARENT_NOT_FOUND`，其余行成功 |
| TC-18 | 导入批次内 `external_id` 重复 | 首行成功，后续行 `IMP_DUPLICATE_IN_FILE` |
| TC-19 | 同一文件重复导入 | 提示疑似重复；`force=true` 后 `dg_asset` 不翻倍 |
| TC-20 | 导入与采集同码 | 更新同一条 `dg_asset`，不新增；状态口径一致 |
| TC-21 | 错误报告下载 | CSV 含 `row_no`，中文无乱码，`viewer` 返回 `DG-4030` |
| TC-22 | 采集/导入后自动注册 | `dg_metadata` 有对应实体；导入覆盖模板列、采集覆盖类基线字段；重复执行不新增 |
| TC-23 | 同一数据源重复实体编码 | 409 / `DG-4002` |
| TC-24 | 手动注册非法实体编码 | 400 / `DG-4001` |
| TC-25 | 标签重复编码 | 409 / `DG-4002` |
| TC-26 | 批量打标重复绑定 | `dg_tag_rel` 不重复，`usageCount` 与关联数一致 |
| TC-27 | 标签删除联动 | 标签软删，关联清空，`GET /metadata?tagId=` 不再命中 |
| TC-28 | 按标签筛选元数据 | 结果与 `dg_tag_rel` 关联一致，分页总数正确 |
| TC-29 | 单次绑定超过 500 条 | 400 / `DG-4001` |
| TC-30 | 批量解绑与重复解绑 | 首次按实际关联返回 `unbound`，重复解绑返回 0，`usageCount` 同步下降 |
| TC-31 | 非法标签颜色 | 400 / `DG-4001`，不落库 |
| TC-32 | 元数据列表字段数 | `columnCount` 与 `dg_metadata_col` 有效行数一致 |

### 10.3 回归红线

每次提交前必须执行：

```bash
npm run tsc && npm run biome:lint && npm test
```

涉及服务端改动时额外执行：

```bash
npm run dev:api
curl http://localhost:8008/api/itop?version=1.3
curl http://localhost:8008/api/idc/datacenters?current=1&pageSize=1
curl http://localhost:8008/api/governance/v1/health
```

---

## 11. 离线部署与交付

### 11.1 交付物清单

```text
3d-datacenter/
├─ dist/                          # 前端构建产物
├─ mock-dist/                     # mock API 打包产物
├─ server/                        # 治理服务（含 sql/ 迁移脚本）
├─ scripts/{mock-server.js,sync-itop-ci.js,bundle-mock.mjs}
├─ Dockerfile
├─ docker-compose.yml
├─ 一键部署.cmd
├─ offline/
│  ├─ images/
│  │  ├─ 3d-datacenter.tar        # 需重新导出
│  │  ├─ itop-patched.tar
│  │  └─ mysql-8.0.tar
│  └─ seed/{itop.sql,config-itop.php,env-production/}
├─ data/                          # 审计等 JSON 运行数据（卷挂载）
└─ docs/{Docker部署指南.md,3D-datacenter本地化部署调试文档.md}
```

### 11.2 镜像构建与导出（联网机器）

```bat
REM 构建并打标签
docker compose build 3d-datacenter

REM 导出（仅本镜像变更，其余两个无需重导）
docker save -o offline\images\3d-datacenter.tar 3d-datacenter:local
```

> 注意：导出前必须确认 `Dockerfile` 运行时阶段已安装 `mysql2` 并拷贝 `server/`，否则离线机器启动会报模块缺失。

### 11.3 一键部署脚本改造（`一键部署.cmd`）

在原有流程后追加以下步骤（保持幂等）：

1. `docker load -i offline\images\3d-datacenter.tar`（原有）。
2. 启动 `itop-db` 并等待 healthy（原有）。
3. **新增**：创建治理库并授权：

```bat
docker exec itop-db mysql -uroot -p%MYSQL_ROOT_PWD% -e "CREATE DATABASE IF NOT EXISTS itop_dg DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT ALL PRIVILEGES ON itop_dg.* TO 'itop'@'%%'; FLUSH PRIVILEGES;"
```

4. `docker compose up -d`（原有）。
5. **新增**：轮询治理健康接口，最多 60 秒：

```bat
curl -s http://localhost:8000/api/governance/v1/health
```

6. 输出部署结果：iTop、平台、治理模块三者状态。

### 11.4 升级流程

1. 备份治理库：

```bat
docker exec itop-db mysqldump -uroot -p%MYSQL_ROOT_PWD% itop_dg > backup\itop_dg_%DATE%.sql
```

2. 导入新镜像 `docker load -i offline\images\3d-datacenter.tar`。
3. `docker compose up -d 3d-datacenter`。
4. 应用启动自动执行未应用迁移。
5. 校验 `/api/governance/v1/health` 与页面主流程。

### 11.5 回滚流程

1. `docker compose down`（保留卷）。
2. 导入上一版本 `3d-datacenter.tar`。
3. 若迁移不兼容，恢复备份 SQL。
4. `docker compose up -d`，校验存量功能。

### 11.6 离线验收清单

| 检查项 | 命令/操作 | 预期 |
|---|---|---|
| 镜像加载 | `docker images` | 3 个镜像存在 |
| 服务状态 | `docker compose ps` | 全部 healthy |
| 平台可访问 | 打开 `http://localhost:8000` | 登录页正常 |
| iTop 可访问 | 打开 `http://localhost:8080` | 登录页正常 |
| 治理健康 | `curl /api/governance/v1/health` | `db: ok` |
| 迁移完成 | 查 `dg_schema_version` | 版本记录齐全 |
| 台账可查 | 打开 `/governance/service/ledger` | 有数据 |
| 审计留痕 | 修改一条标准后查 `/governance/audit/change` | 有记录 |
| 无公网依赖 | 断网后重启 compose | 服务正常 |

### 11.7 常见故障

| 现象 | 原因 | 处理 |
|---|---|---|
| 启动报 `Cannot find module 'mysql2'` | 镜像未安装依赖 | 检查 Dockerfile 运行时 `npm install` |
| `DG-5001` 连接失败 | 库/账号/授权缺失 | 执行 11.3 第 3 步，检查 `DG_DB_*` |
| 迁移失败退出 | SQL 与既有表冲突 | 查看日志脚本名，手工比对 `dg_schema_version` |
| 采集 `DG-5020` | iTop 不可达或密钥错误 | 检查 `ITOP_BASE_URL`、`ITOP_API_KEY` |
| 页面 404 | `server/` 未拷贝进镜像 | 检查 Dockerfile `COPY --from=builder /app/server` |
| 导出乱码 | 缺少 BOM | 检查导出实现 `\uFEFF` 前缀 |
| 导入整批 `invalid` | 表头缺列/多列、编码非 UTF-8/GB18030、实体编码非法 | 用 `/import-templates` 重新下载模板，按表头逐列核对 |
| 导入行级 `IMP_PARENT_NOT_FOUND` | 机柜/机房未先导入或编码不一致 | 按机房 → 机柜 → 设备顺序导入，核对 `datacenter_code`、`cabinet_code` |

---

## 12. 风险与规避

| 风险 | 影响 | 规避 |
|---|---|---|
| 过渡期身份头可伪造 | 中 | 内网部署；S6 建立角色/范围；后续接真实会话 |
| iTop 增量过滤能力不确定 | 中 | 时间戳与 ID 水位双策略 + 全量回退，日志标记模式 |
| 已有 `itop-db` 数据卷无法执行初始化脚本 | 高 | 部署脚本幂等建库授权；表结构由应用迁移 |
| `dataStandard.ts` 的 localStorage 数据与治理库并存 | 中 | S1 后提供一次性导入脚本，随后该模块改调新 API |
| 一次性铺开 6 模块导致延期 | 高 | 三批交付：S0–S3（MVP）→ S4–S5 → S6 |
| 大台账导出阻塞事件循环 | 中 | 流式写 CSV、分批查询、限制单次导出上限（如 5 万行） |
| 单实例调度重复执行 | 中 | 进程内锁 + 数据库状态双重校验 |
| 大批量外部导入阻塞事件循环 | 中 | 单文件 ≤5000 行、500 行/事务、预检与执行分离、超限拒绝 |
| 离线包遗漏重导 | 低 | 11.6 清单强制校验镜像时间戳与 health |

---

## 13. 附录

### 13.1 标准种子数据（S1）

**数据字典（`005_seed_dict_full.sql`）**

| domain_code | dict_code | 字典名称 | 取值（`item_value`） |
|---|---|---|---|
| datacenter | `datacenter_status` | 机房运行状态 | active / maintenance / offline |
| datacenter | `datacenter_zone_type` | 机房区域类型 | zone / hot_aisle / cold_aisle / restricted / other |
| datacenter | `datacenter_facility_type` | 机房设施类型 | ups / crac / pdu / sensor / door / camera / fire_extinguisher / other |
| cabinet | `cabinet_status` | 机柜状态 | normal / warning / error / offline |
| device | `device_status` | 设备生命周期状态 | in_use / idle / maintenance / retired |
| device | `device_runtime_status` | 设备运行状态 | online / offline / warning / error / maintenance |
| device | `device_category` | 设备类型 | switch / router / server / storage / firewall / loadbalancer / other |
| device | `itop_lifecycle_status` | iTop 生命周期状态（源） | stock / implementation / production / obsolete |
| network | `port_status` | 端口状态 | up / down / disabled / error |
| network | `port_link_status` | 端口连接状态 | connected / disconnected |
| network | `port_type` | 端口类型 | RJ45 / SFP / SFP+ / QSFP+ / QSFP28 / FC / USB / Console / Power |
| network | `port_speed` | 端口速率 | 100M / 1G / 10G / 25G / 40G / 100G / N/A |
| network | `connection_status` | 连接状态 | active / inactive / faulty |
| network | `connection_type` | 连接类型 | network / power / management / storage / stack |
| network | `cable_type` | 线缆类型 | Cat5e / Cat6 / Cat6a / Cat7 / SingleModeFiber / MultiModeFiber / DAC / AOC / PowerCable |
| power | `power_node_type` | 电力节点类型 | utility / ups / pdu / device |
| power | `power_link_status` | 电力链路状态 | active / inactive / fault |
| power | `power_path` | 供电回路 | A / B |
| power | `power_status` | 电力设备状态 | online / offline / warning |

> 一致性约束：`item_value` 必须与 `types/idc.d.ts` 枚举字面量一致；每个字典对应一条同名 `<dict_code>_enum` 值域，`enum_values` 与启用项完全相同。
> 消费方式：`GET /standard/dicts/resolve?domainCode=&dictCode=`，或页面「导出 JSON」。

**编码规范**

| spec_code | target_entity | target_field | regex |
|---|---|---|---|
| `dc_code` | datacenter | code | `^DC-[A-Z0-9]{3,8}$` |
| `cabinet_code` | cabinet | code | `^CAB-[A-Z0-9]{3,10}$` |
| `device_sn` | device | serial_number | `^[A-Z0-9]{8,32}$` |
| `management_ip` | device | management_ip | `^(\d{1,3}\.){3}\d{1,3}$` |
| `u_position` | device | u_start | `^\d{1,2}$` |
| `asset_code` | device | asset_code | `^[A-Z][A-Z0-9-]{2,63}$` |
| `port_number` | port | port_number | `^[A-Za-z]{1,6}\d+(/\d+)*$` |
| `cable_number` | connection | cable_number | `^[A-Z][A-Z0-9-]{2,63}$` |
| `location_name` | datacenter | name | `^[\u4e00-\u9fa5A-Za-z0-9()（）\-_ ]{2,64}$` |

**业务规则（初始）**

| rule_code | rule_type | target_entity | rule_config |
|---|---|---|---|
| `device_asset_code_required` | required | device | `{"field":"asset_code"}` |
| `device_sn_unique` | unique | device | `{"field":"serial_number"}` |
| `device_u_range` | range | device | `{"field":"u_start","min":1,"max":60}` |
| `device_ip_regex` | regex | device | `{"field":"management_ip","pattern":"^(\\d{1,3}\\.){3}\\d{1,3}$"}` |
| `cabinet_dc_consistency` | cross_source | cabinet | `{"field":"datacenter_code"}` |

### 13.2 资产字段映射基线

| 本地（`types/idc.d.ts`） | iTop class | iTop 字段 | 说明 |
|---|---|---|---|
| `Datacenter.code` | `Datacenter` | `name` | 机房编码；无 `external_id` 扩展时以 `name` 兜底，生产建议用导入维护 |
| `Cabinet.id` | `Rack` | `external_id` | 机柜唯一标识 |
| `Cabinet.datacenterId` | `Rack` | `dc_external_id` | 所属机房 |
| `Cabinet.code` | `Rack` | `name`（或扩展字段） | 机柜编码 |
| `Device.id` | `Server` / `NetworkDevice` | `external_id` | 设备唯一标识 |
| `Device.cabinetId` | `Server` / `NetworkDevice` | `cabinet_external_id` | 所属机柜 |
| `Device.serialNumber` | `Server` / `NetworkDevice` | `serialnumber` | SN |
| `Device.managementIp` | — | 无直接字段，存扩展或 `description` | 一致性校验以本地为准 |

### 13.3 环境变量清单

见第 6.3 节。新增变量必须同时更新 `.env.example`、`docker-compose.yml`、`README.md` 与本文档。

### 13.4 文件变更总清单

| 类型 | 路径 |
|---|---|
| 新增 | `server/create-app.js`、`server/dev-api.js`、`server/governance/**`、`server/__tests__/**` |
| 新增 | `server/governance/engines/importer.js`、`server/governance/modules/import.js`、`server/governance/sql/009_import.sql`、`server/__tests__/importer.test.js` |
| 新增 | `src/services/governance/**` |
| 修改 | `scripts/mock-server.js`、`package.json`、`Dockerfile`、`docker-compose.yml`、`一键部署.cmd`、`.env.example`、`README.md`、`CHANGELOG.md` |
| 修改 | `src/services/admin/constants.ts`、`src/access.ts` |
| 重写 | `src/pages/Admin/Governance/*.tsx`（17 个） |
| 保持 | `config/routes.ts`、`scripts/sync-itop-ci.js`、`src/services/workorder/**`、`src/services/idc/**` |

### 13.5 阶段提示词模板

**S0**

```text
在 3d-datacenter 工程内搭建治理服务骨架：
1. 从 scripts/mock-server.js 抽取 server/create-app.js，保持 /api/itop 代理与 mock 路由注册顺序；
2. 新增 /api/governance/v1 路由与 GET /health；
3. 用 mysql2 建连接池（DG_DB_* 环境变量），启动时校验配置；
4. 实现迁移器，按文件名升序执行 server/governance/sql/*.sql，记录 dg_schema_version；
5. 新增 server/dev-api.js 监听 8008，package.json 增加 dev:api；
6. 改造 Dockerfile 运行时安装 mysql2 并 COPY server/；compose 增加 DG_DB_* 与 itop-db 健康依赖。
禁止引入 FastAPI、Redis、Vue。完成后执行 tsc、lint、build、compose 健康检查。
```

**S2**

```text
实现元数据采集与外部导入：
- 数据源 CRUD 与 POST /sources/{id}/test（iTop core/check）；
- 采集任务 CRUD、启停、手动执行；
- collector 引擎：core/get 分页拉取 Rack/Server/NetworkDevice（每页 500，超时 15s，重试 3 次），
  按 external_id / cabinet_external_id / dc_external_id 归一化，upsert dg_asset，写 dg_collect_log 与 dg_lineage；
- 增量优先 last_update 过滤，失败回退 id 水位；
- importer 引擎：CSV 模板下载（UTF-8 BOM）、上传预检、分批执行、行级错误报告；
  模板覆盖 datacenter/cabinet/server/network_device，校验复用 dg_code_spec 与 dg_data_dict，
  父级引用必须完整，upsert 键与采集一致 (entity_type, external_id)，同文件 md5 重复需 force；
  本地数据源列表提供「导入数据」入口，导入批次与元数据注册按可选 sourceId 归属该数据源；
- 元数据注册：采集、导入成功后按 (source_id, entity_code) upsert dg_metadata，字段按 (metadata_id, col_code)
  upsert dg_metadata_col，覆盖四类实体与模板列；机房由导入/手动注册；导入注册失败仅告警不回滚批次；
  提供 /metadata 列表（数据源/实体/关键字/标签筛选、columnCount）、详情（字段+标签）、手动注册（可带 columns）、编辑、软删，
  同数据源重复实体编码返回 DG-4002；
- 标签管理：/tags CRUD（tagCode 小写编码唯一、tagName 必填、tagGroup/color 可选且颜色需合法、usageCount），
  /metadata/{id}/tags 绑定与 /metadata/{id}/tags/{tagId} 解绑，/tags/batch 批量打标、
  /tags/batch-unbind 批量解绑（单次 ≤500，写幂等）；删除标签与元数据同步清理 dg_tag_rel；写操作要求 governance:write；
- 禁止写 iTop；重复采集与重复导入必须幂等。
补充单测：iTop 正常、iTop 超时、重复采集不重复入库；模板表头、缺必填、父级缺失、批次内重复、二次导入；
元数据注册幂等、标签重复绑定不重复计数、标签删除联动。
```

**S5**

```text
实现质量引擎的 5 类规则（required/unique/range/regex/cross_source）：
- 从 dg_business_rule 读取 rule_config；
- 对 dg_asset 批量校验，输出 issues_json 与 score=100-Σ(weight×violation_rate×100)；
- 更新 dg_asset.quality_status；写 dg_lineage（asset→quality）；
- 单测覆盖：必填缺失、IP 重复、U 位越界、编码不合规、机房不一致、全部通过。
```

---

### 13.6 建模种子数据（S4）

**实体模型（`006_seed_modeling.sql`）**

| entity_code | 实体名称 | itop_class | 说明 |
|---|---|---|---|
| `datacenter` | 机房 | `Datacenter` | 顶层物理单元，对应 iTop Datacenter(Location) |
| `cabinet` | 机柜 | `Rack` | 与采集端 `CLASS_META.cabinet` 一致 |
| `server` | 服务器 | `Server` | 与采集端 `CLASS_META.server` 一致 |
| `network_device` | 网络设备 | `NetworkDevice` | 与采集端 `CLASS_META.network_device` 一致 |
| `port` | 端口 | `PhysicalInterface` | 设备物理端口 |
| `connection` | 连接 | `lnkConnectableCIToNetworkDevice` | 设备/端口间物理连接 |

**关系模型（父实体 → 子实体）**

| relation_code | 关系名称 | parent_entity | child_entity | relation_type |
|---|---|---|---|---|
| `datacenter_contains_cabinet` | 机房包含机柜 | datacenter | cabinet | contains |
| `cabinet_contains_server` | 机柜包含服务器 | cabinet | server | contains |
| `cabinet_contains_network_device` | 机柜包含网络设备 | cabinet | network_device | contains |
| `server_contains_port` | 服务器包含端口 | server | port | contains |
| `network_device_contains_port` | 网络设备包含端口 | network_device | port | contains |
| `port_connects_port` | 端口互连 | port | port | connects |
| `connection_links_port` | 连接关联端口 | connection | port | links |
| `server_depends_network_device` | 服务器依赖网络设备 | server | network_device | depends |

> 一致性约束：采集侧 `entity_code` 必须与 `collector.js` 的 `CLASS_META.entityCode` 一致（`cabinet|server|network_device`）；`datacenter` 仅通过外部导入维护，不进入采集。`relation_type` ∈ `contains|connects|depends|deployed|links|references`；新增关系必须保证父子实体已建模。
> 映射联动：`/modeling/mappings/defaults/:itopClass` 返回的 `entityCode` 保持 `cabinet` / `server` / `network_device`；`datacenter` 由导入维护，不进入默认映射接口。

### 13.7 iTop ↔ 3D 孪生模型映射（S4 字段映射）

**v1 基线映射（`007_seed_mapping.sql` + `008_fix_mapping_status.sql`，共 22 条）**

| 实体 | iTop 类 | 本地字段 | iTop 字段 | 类型 | 必填 | transform |
|---|---|---|---|---|---|---|
| cabinet | Rack | `entity_code` | external_id | string | 是 | trim |
| cabinet | Rack | `entity_type` | external_id | string | 是 | trim |
| cabinet | Rack | `asset_code` | external_id | string | 是 | trim |
| cabinet | Rack | `asset_name` | name | string | 是 | trim |
| cabinet | Rack | `datacenter_code` | dc_external_id | string | 否 | trim |
| cabinet | Rack | `cabinet_code` | external_id | string | 是 | trim |
| server | Server | `entity_code` | external_id | string | 是 | trim |
| server | Server | `entity_type` | external_id | string | 是 | trim |
| server | Server | `asset_code` | external_id | string | 是 | trim |
| server | Server | `asset_name` | name | string | 是 | trim |
| server | Server | `serial_number` | serialnumber | string | 否 | trim |
| server | Server | `management_ip` | managementip | string | 否 | trim |
| server | Server | `cabinet_code` | cabinet_external_id | string | 否 | trim |
| server | Server | `status` | status | string | 否 | itop_status |
| network_device | NetworkDevice | `entity_code` | external_id | string | 是 | trim |
| network_device | NetworkDevice | `entity_type` | external_id | string | 是 | trim |
| network_device | NetworkDevice | `asset_code` | external_id | string | 是 | trim |
| network_device | NetworkDevice | `asset_name` | name | string | 是 | trim |
| network_device | NetworkDevice | `serial_number` | serialnumber | string | 否 | trim |
| network_device | NetworkDevice | `management_ip` | managementip | string | 否 | trim |
| network_device | NetworkDevice | `cabinet_code` | cabinet_external_id | string | 否 | trim |
| network_device | NetworkDevice | `status` | status | string | 否 | itop_status |

**一致性约束**

1. `entity_code` 必须已建模，且实体声明的 `itop_class` 与本条映射一致（`POST /modeling/mappings` 强校验，不一致返回 `DG-4001`）。
2. `local_field` ∈ `mapper.LOCAL_FIELDS`；`data_type` 必须与该字段声明类型一致；**同一批次内 `local_field` 不可重复**。
3. `transform` ∈ `none|trim|upper|lower|itop_status`。
4. `itop_field` 必须在该类白名单内（`mapper.ITOP_FIELDS_BY_CLASS`）：
   - Rack：`external_id` / `dc_external_id` / `name` / `status`
   - Server / NetworkDevice：`external_id` / `cabinet_external_id` / `name` / `serialnumber` / `status` / `managementip`
5. `management_ip` 映射 `managementip` 为前向兼容占位——iTop 原生无该字段，当前采集为空；如需真实 IP，应在 `dc3d-ext` 扩展中增加 `managementip` 字段。
6. 机柜不映射 `status`：iTop `Rack.status` 为生命周期枚举，而 `cabinet_status` 字典是健康状态（normal/warning/error/offline），语义不同，避免错误映射。
7. 外部导入通道复用本表 `local_field` 口径；机柜 `status` 仅在导入时允许按 `cabinet_status` 写入，iTop 采集仍不映射 `Rack.status`（见第 6 条）。

**状态归一化（`itop_status`）**

| iTop status | 归一化值 | 对应 `device_status` 字典 |
|---|---|---|
| stock | idle | 空闲 |
| implementation | in_use | 在用 |
| production | in_use | 在用 |
| obsolete | retired | 退役 |

**表单受控输入**

映射编辑行不再手填字段：本地字段、iTop 字段、类型、转换均来自 `GET /modeling/constants`（`localFields` / `itopFieldsByClass` / `dataTypes` / `transforms`），选择本地字段时自动带出其声明类型，从源头避免拼写与类型漂移。

**采集落库**

配置了上述映射后，采集引擎按 `itopClass` 加载最新版本映射，并将 `u_start` / `u_end` / `status` / `owner` 一并写入 `dg_asset`（此前仅落 9 个基础字段）。`status` 经 `itop_status` 转换后与数据字典一致。

**反向同步（3D → iTop）**

`scripts/sync-itop-ci.js` 与本表互为镜像：

| 3D 对象 | iTop 类 | 标识映射 |
|---|---|---|
| Cabinet | Rack | `external_id = cabinet.id`，`dc_external_id = cabinet.datacenterId` |
| Device（switch/router/firewall） | NetworkDevice | `external_id = device.id`，`cabinet_external_id = device.cabinetId` |
| Device（其余） | Server | `external_id = device.id`，`cabinet_external_id = device.cabinetId` |

**文档版本**：v2.0（对齐方案 A，可执行版）
**替代关系**：本文件替代 v1.0《数据治理模块设计开发实施方案（适配 iTop + MySQL + 3D-Datacenters）》。
**配套文件**：《数据治理模块改版实施方案（方案A）》。
