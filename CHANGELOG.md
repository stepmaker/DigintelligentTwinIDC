# 更新日志

## 2026-11-19

### S4 iTop ↔ 3D 孪生映射深化（受控输入 + 状态口径）

- 🎛️ 映射编辑改为受控下拉：本地字段/iTop 字段/类型/转换全部取自 `/modeling/constants`，选择本地字段自动带出声明类型，避免拼写与类型漂移
- 🔒 新增两条服务端一致性校验：同批次 `local_field` 不可重复；`itop_field` 必须命中类字段白名单（`ITOP_FIELDS_BY_CLASS`）
- 🔄 新增 `itop_status` 转换：`stock→idle`、`implementation/production→in_use`、`obsolete→retired`，与 `device_status` 字典完全对齐
- 🧹 修正机柜状态口径：移除 Rack `status` 映射（iTop 生命周期 ≠ 机柜健康状态 normal/warning/error/offline）
- 📊 映射基线调整为 22 条（Rack 6 / Server 8 / NetworkDevice 8），新增迁移 `008_fix_mapping_status.sql`
- ✅ 验证：全量采集 85 条，Server/NetworkDevice `status=in_use`、Rack 为空；重复字段与非法字段均返回 `DG-4001`；`tsc` 0 error、Biome 0 error/0 warning

### S4 iTop ↔ 3D 孪生模型映射完善

- 🗺️ 新增 `server/governance/sql/007_seed_mapping.sql`：Rack/Server/NetworkDevice 三个类的 v1 基线字段映射共 23 条，幂等可重复执行
- 🎯 一致性：映射实体与 iTop 类强绑定——`POST /modeling/mappings` 校验实体声明的 `itop_class` 必须与映射一致，不一致返回 `DG-4001`
- 📥 完整性：采集引擎 `upsertAsset` 补齐 `u_start` / `u_end` / `status` / `owner` 落库（此前映射了也不入库）；实测 85 条资产 `status=production` 正确写入
- 🖥️ 可操作：映射页目标实体按所选 iTop 类自动过滤，避免选出不兼容实体
- 📄 文档新增 13.7 节：v1 映射表、一致性约束、`management_ip` 前向兼容说明、3D→iTop 反向同步对照
- ✅ 验证：SQL 连续执行两次（7/8/8 条不变）；真实采集 85 条 0 失败；`tsc` 0 error、Biome 0 error/0 warning；迁移记录 `007_seed_mapping`

### S4 数据建模完善（实体模型 / 关系模型）

- 🧱 新增 `server/governance/sql/006_seed_modeling.sql`：6 个实体模型、8 条关系模型，幂等可重复执行
- 🏗️ 实体覆盖 `datacenter`（Datacenter）/ `cabinet`（Rack）/ `server`（Server）/ `network_device`（NetworkDevice）/ `port`（PhysicalInterface）/ `connection`（lnkConnectableCIToNetworkDevice）
- 🔗 关系覆盖机房→机柜→服务器/网络设备→端口的分层包含，以及端口互连（connects）、连接关联端口（links）、服务器依赖网络设备（depends）
- 🎯 一致性：`entity_code` 与采集端 `CLASS_META` 完全一致（cabinet/server/network_device），关系 `parent/child` 均通过实体存在性校验，`relation_type` 限定在 `RELATION_TYPES`
- 🐞 修正 `/modeling/mappings/defaults/:itopClass` 的实体编码口径：`rack→cabinet`、`networkdevice→network_device`（原为 `itopClass.toLowerCase()`）
- 🖥️ 实体页 iTop 类选项补齐 Datacenter / PhysicalInterface / lnkConnectableCIToNetworkDevice
- ✅ 验证：SQL 连续执行两次数量不变（6 实体 / 8 关系）；`tsc` 0 error、Biome 通过；建模接口返回 6/8，默认映射 entityCode 正确

### S1 数据字典完善（机房 / 机柜 / 设备 / 网络 / 电力）

- 🌱 新增 `server/governance/sql/005_seed_dict_full.sql`：18 个新增业务字典 + 收敛后的 `device_status`（共 19 个字典 / 91 个字典项）、18 条值域标准、4 条编码规范，全部幂等可重复执行
- 🧭 字典覆盖 `datacenter`（运行状态/区域类型/设施类型）、`cabinet`（状态）、`device`（生命周期/运行状态/设备类型/iTop 源状态）、`network`（端口状态/连接状态/端口类型/速率/连接类型/线缆类型）、`power`（节点类型/链路状态/供电回路/设备状态）
- 🔗 一致性收敛：`item_value` 与 `types/idc.d.ts` 枚举字面量一一对齐；每条枚举值域与对应字典启用项完全一致（19/19 校验通过）；`device_status` 明确为「设备生命周期状态」，新增 `device_runtime_status` 区分运行态
- 🧩 新增 `GET /standard/dicts/resolve?domainCode=&dictCode=`：按业务域+字典编码解析启用项，供业务模块直接消费
- 🖥️ 字典页新增「引用标识」（`domain.dictCode`）列与「导出 JSON」按钮，便于前后端按统一标识对接
- ✅ 验证：`npm run tsc` 0 error、Biome 通过；SQL 连续执行两次数量不变（19 字典 / 91 项 / 19 值域 / 9 编码规范）；容器内迁移记录 `005_seed_dict_full`

### S7 联调、测试与离线交付

- 🔁 新增 `server/__tests__/e2e.api.test.js` 全链路演练：标准 → 采集（假 iTop）→ 清洗 → 质量 → 台账 → 地图 → 血缘 → 审计，同时覆盖迁移幂等（TC-13）与 CSV 导出 BOM 无乱码
- 🐞 修复质量引擎资产状态误置 `unchecked`：无违规资产改为 `pass`，仅在规则全部跳过时保留 `unchecked`
- ✅ 自动化回归：`npm run tsc` 0 error；`npm run biome:lint` 0 error / 0 warning；`npm run build` 成功；`npm test` 141 passed / 68 skipped（集成用例需 `DG_TEST_DB=1`）
- 🧹 代码质量清理（按目录分批）：先修正 `biome.json` 将 `offline/`（第三方 iTop 静态资源）排除，再逐目录清理存量诊断：`src/components/3d`、`src/pages/*`、`scripts/`、`src/requestErrorConfig.ts`，全部 safe/unsafe 修复均经 `tsc` + `npm run build` + `npm test` 验证
- 🐳 容器构建与健康检查：`docker compose build 3d-datacenter` 成功（283 MB）；`/healthz` 200；接入 MySQL 后 `/api/governance/v1/health` 200；重启后 `dg_schema_version` 仍为 4 条（迁移幂等）
- 📦 离线交付：重新导出 `offline/images/3d-datacenter.tar`（61.8 MB）并 `docker load` 校验通过；容器/网络/测试库已清理
- 📝 文档：README 补充 S1-S6 能力清单与验收门禁；`docs/Docker部署指南.md` 新增治理库运维、升级回滚与治理故障排查
- 🧪 服务端测试覆盖：S0-S7 共 **128 条**（单测 + 真实 MySQL 集成）全部通过

## 2026-11-18

- 🗄️ 新增数据治理模块 S0 基础设施：`server/create-app.js` 应用装配拆分
- 🧩 新增 `/api/governance/v1` 路由与健康检查（数据库连通状态）
- 🛠️ 新增 mysql2 连接池、环境变量配置与启动迁移器（`dg_schema_version` 幂等）
- 🧱 新增 `itop_dg` 29 张表初始化脚本（标准/元数据/资产/建模/加工/权限）
- 🚀 新增 `npm run dev:api`（监听 8008，对齐 Umi `/api/` 代理）
- 🐳 Dockerfile 运行时安装 mysql2 并拷贝 `server/`；compose 注入 `DG_DB_*` 与数据库健康依赖
- 📦 `一键部署.cmd` 自动创建 `itop_dg` 库并校验治理健康接口
- ✅ 新增 S0 验收单测（healthz、治理健康、404 错误码）
- 📌 `mysql2` 声明为 devDependency 并更新 `yarn.lock`，本地开发与镜像构建保持一致

### S1 数据标准管理

- 🧩 新增字典 / 字典项 / 编码规范 / 值域 / 业务规则 CRUD 与分页检索接口
- 🧪 新增规则引擎（必填 / 唯一 / 区间 / 正则 / 跨源）与规则试算、编码试算接口
- 🧾 所有标准写操作在同一事务内写入 `dg_change_record` 变更审计
- 🔐 新增治理鉴权与权限点 `governance:read|write|execute|export`，并按角色预置
- 🌱 新增 `002_seed_standard.sql`：5 条编码规范、5 条业务规则、设备状态字典与值域
- 🖥️ 完成 4 个标准管理页面（ProTable 检索 + 表单维护 + 规则/编码试算）
- ✅ 新增 S1 单元测试与真实 MySQL 集成测试（含审计、越权、非法正则场景）

### S2 元数据采集与注册

- 🧩 新增数据源 CRUD 与连通性测试接口，密钥仅保存环境变量名，不可达返回 `DG-5002`
- 🤖 新增 iTop REST 1.3 只读客户端（core/check、core/get，超时与指数退避重试）
- ⚙️ 新增采集引擎：分页/增量水位、`dg_asset` 幂等 upsert、元数据与字段自动注册、`dg_lineage` 落库
- 🕒 新增采集任务 CRUD/启停/手动执行/日志查询与 60s 进程内调度器
- 🏷️ 新增标签 CRUD、元数据绑定/解绑与批量打标
- 🌱 新增 `003_seed_metadata.sql`：iTop/本地数据源、示例采集任务、4 个治理标签
- 🖥️ 完成 3 个元数据页面（数据源与任务、元数据目录与字段详情、标签管理）
- ✅ 新增采集客户端单测与真实 MySQL 集成测试（含假 iTop 服务、幂等、失败落日志、越权）

### S3 台账、变更审计与导出

- 🧩 新增 `GET /ledger` 多条件分页（实体类型/iTop 类/关键字/机房/机柜/质量状态，排序白名单）
- 📤 新增 `GET /ledger/export` 流式 CSV 导出（UTF-8 BOM、单次 5 万行上限、文件名 `台账_yyyyMMddHHmm.csv`）
- 🧾 新增 `GET /changes`、`GET /changes/{id}`：变更记录分页与前后 JSON 快照
- 🪵 新增 `GET /operation-logs` 与操作日志中间件：写/执行/导出请求自动留痕，权限失败同样记录
- 🖥️ 完成资产台账页（筛选、排序、列配置、导出）与变更审计页（列表、差异对比、操作日志 Tab）
- ✅ 新增台账查询/CSV 转义/审计条件/动作识别单测与真实 MySQL 集成测试

### S4 数据建模与字段映射

- 🧩 新增 `GET /modeling/constants`：关系类型、transform、dataType、本地字段枚举
- 📐 新增实体模型 `GET/POST/PUT/DELETE /modeling/entities`（编码唯一、iTop 类、状态）
- 🔗 新增关系模型 `GET/POST/PUT/DELETE /modeling/relations`（自动校验父/子实体存在）
- 🗺️ 新增字段映射 `GET/POST/PUT/DELETE /modeling/mappings`：版本自动递增，同 entity_code 下按行整体成批写入
- ✅ 新增 `POST /modeling/mappings/validate`：校验本地字段编码、data_type 与 LOCAL_FIELDS 声明类型兼容、transform 合法
- 🧩 新增 `GET /modeling/mappings/defaults/:itopClass`：返回 Rack/Server/NetworkDevice 内置默认映射
- ⚙️ 新增 `engines/mapper.js`：归一化引擎（DEFAULT_MAPPINGS 基线、类型兼容、transform 管道、必填缺失回退）
- 🔌 改造 S2 采集引擎：`loadConfiguredMappings` 优先读 dg_model_mapping 最新版本，无配置回退 DEFAULT_MAPPINGS
- 🖥️ 完成实体建模页（CRUD + Modal）、关系建模页（父/子实体选择）、字段映射页（批量行编辑 + 校验 + 加载默认映射）
- ✅ 新增 mapper/collector 纯函数单测与 modeling.api.test.js（真实 MySQL 11 条 + S1-S3 回归 21 条全过）

### S5 清洗、质量与血缘

- 🧹 **数据清洗**：新增 `engines/cleaner.js` 清洗引擎（7 类规则：trim / upper / lower / ip_normalize / default_value / regex_replace / enum_map），支持 dry-run 预演、按 sort_no 顺序执行、停用规则跳过、规则校验（字段正则、regex_replace 必须 pattern、enum_map 必须 mapping）
- 📐 **清洗路由**：新增 `GET/POST/PUT/DELETE /clean-jobs` + `/:id/rules` + `POST /:id/run|dry-run`，写操作在事务内记录变更审计
- ✨ **数据质量引擎**：新增 `engines/quality.js`，复用 `engines/rules.js` 的 evaluateRule 做 5 类规则评分，跨源规则自动从 dg_asset 拉取 distinct 外部值，聚合评分公式 `max(0, 100 - Σ(rule.weight × violation_rate × 100))`，逐 asset 打 `quality_status: pass/fail/unchecked`
- 🧩 **质量路由**：新增 `GET/POST/PUT/DELETE /quality-jobs`（创建时校验 ruleIds 引用的规则真实存在且启用）+ `POST /:id/run`（execute 权限）+ `GET /quality-results?jobId&entityCode&startTime&endTime`（issues 明细 + 计数）
- 🔗 **血缘引擎**：新增 `engines/lineage.js`，MySQL 8.0 递归 CTE 查询（`direction=up|down` + `depth=1~3`），6 类节点 `source / metadata / asset / clean / quality / ledger`，`writeEdges(conn, batchId, edges)` 批量写
- 📍 **血缘路由**：新增 `GET /lineage?nodeType&nodeId&direction&depth`（白名单校验 + collate 统一 `utf8mb4_unicode_ci` 避免跨表比较错误）
- 🔌 **治理模块挂载**：`index.js` 新增 `/clean-jobs`、`/quality-jobs`、`/quality-results`、`/lineage` 四个前缀；`audit.js` RESOURCE_MAP 补充 `clean-jobs → clean-job`、`quality-jobs → quality-job`、`lineage → lineage`
- 🖥️ **前端**：ProcessingCleansing.tsx（任务 CRUD + 规则编排 Tab + dry-run / run 结果展示）、ProcessingQuality.tsx（质量任务 + 执行按钮 + 结果分页 + issues 可展开明细 + 评分统计面板）、ProcessingLineage.tsx（nodeType/nodeId/direction/depth 查询 + 层级树 + 边明细）；新增 `services/governance/processing.ts` 服务层
- 🧪 **测试**：新增 cleaner.js 纯函数单测 10 条、quality.js 纯函数单测 4 条、S5 真实 MySQL 集成测试 14 条；S0-S5 全量回归 **79 条** 全绿
- 🗣️ **踩坑修复**：express 路由 `/constants` 被 `/:id` 先匹配导致 400 → 改为声明顺序前移；mysql2 `execute` 不支持 `??` 标识符占位符 → 用白名单 + 反引号手动拼接；`IN (?)` + 数组参数不展开 → 手动占位符；CTE 两次引用同表别名冲突 → 改为 `FROM lineage_q q INNER JOIN dg_lineage l ON ...`；递归 CTE collate 不一致 → 统一 `COLLATE utf8mb4_unicode_ci`；buildCrossSourceExternalValues 拉字段值时字段名白名单防 SQL 注入

### S6 数据地图与权限

- 🗺️ **数据地图**：新增 `modules/map.js`，`GET /map/search` 支持关键字 / 实体类型 / 标签 / 质量状态筛选，`GET /map/{id}` 返回资产 + 标签 + 质量摘要（含本资产违规明细）+ 关联元数据 + 血缘上下游计数
- 🏷️ **标签口径统一**：地图与台账的 `tagId` 过滤均通过 `dg_metadata → dg_tag_rel → itop_class` 关联，保证「地图按标签过滤结果与台账一致」
- 🔐 **权限落库**：新增 `sql/004_seed_permission.sql` 初始化 4 个权限点与 admin/engineer/operator/viewer 角色授权矩阵；`middleware/auth.js` 改为优先读取 `dg_sys_role_perm`，读库失败回退静态矩阵
- 🧩 **权限接口**：新增 `GET /roles`、`PUT /roles/{id}/permissions`（事务内重写授权点 + 写 `dg_change_record`）、`GET /permissions`、`GET /me/permissions`
- 🎯 **数据范围**：新增 `engines/scope.js`，按 `dg_user_scope` 过滤 `datacenter_code`；admin 直通，其他角色未配置范围时返回空集，越权查询不报错；台账查询 / CSV 导出 / 地图检索与详情全部接入
- 🧾 **范围管理**：新增 `GET/POST/DELETE /user-scopes`，重复配置返回 `DG-4002`，变更写审计
- 🚫 **错误码对齐**：权限不足由 `DG-4031` 统一为方案约定的 `DG-4030`（403），同步更新 S1-S4 相关断言
- 🖥️ **前端**：`ServiceMap.tsx` 完成检索 + 详情 Drawer（资产 / 标签 / 质量 / 元数据 / 血缘入口），`AuditPermissions.tsx` 完成角色权限矩阵编辑与用户数据范围管理；血缘页支持从地图带参直达并自动查询
- ✅ **测试**：新增 `scope.test.js` 6 条纯函数单测、`s6.api.test.js` 13 条真实 MySQL 集成测试（数据范围隔离、越权 403、地图/台账标签一致性、角色授权审计）；S0-S6 全量回归 **119 条** 全绿，`tsc` 与 Biome 检查通过

## 2026-04-23

- ⚡️ 3D 动画与闪烁统一批处理（AnimationRegistry），减少每帧 React 重渲染
- 🧮 机柜 LOD 批量计算与阈值滞回（hysteresis），降低距离计算与切换抖动
- 🧱 远距机柜 LOW LOD 改为 Instanced 渲染，并支持告警状态灯闪烁
- 🎯 Instanced 交互优化（instanceId 直取），减少射线检测与颜色更新开销
- 🏷️ 机柜标签改为 hover / 选中 / 高亮时显示，减少 DOM 与布局开销
- 🐛 修复 Cabinet3D 常量引用顺序导致的运行时报错（TDZ）

## 2026-04-22

- 🗺️ 新增 2D 机房布局编辑器，并与 3D 场景联动
- 🧲 增加智能吸附与参考线提示，支持吸附命中信息展示
- 🧩 支持 Shift 多选/框选，多对象对齐/分布/批量旋转
- 🧱 增加图层显示/隐藏与锁定（机柜/区域/设施）
- 🎛️ 工具区布局与配色优化；属性面板改为右侧抽屉，选中时显示
- 🧷 增加设备上架容量校验
- 🔐 完善登录会话治理与 token 刷新
- 🚦 优化 401/403 跳转与请求错误提示
- 🧹 更新忽略项与合并相关变更
