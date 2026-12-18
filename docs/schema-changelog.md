# 表结构演进记录（Schema Changelog）

> 适用范围：`itop_dg`（数据治理）、`itop_ops`（智慧运维 / 电源管理）
> 目的：记录表结构的每次演进，避免仿真数据、接口代码、设计文档与实际 DDL 脱节。
> 配套校验：`npm run schema:dump` / `npm run schema:check` / `npm run lint:simdata`（见文末）。

## 1. 变更流程

每次调整表结构必须按以下顺序执行，缺一不可：

1. **新增迁移文件**：`server/ops/sql/NNN_xxx.sql`，只做增量变更；
   - MySQL 8 不支持 `ADD COLUMN IF NOT EXISTS`，统一用 `information_schema.COLUMNS` 判断后 `PREPARE` 执行；
   - 新表唯一键必须包含 `deleted`，保证迁移可重复执行。
2. **更新快照**：`npm run schema:dump`，刷新 `simdata/.schema-snapshot.json`。
3. **校验仿真 SQL**：`npm run schema:check`，字段不匹配会阻断（退出码 1）。
4. **Lint 仿真 SQL**：`npm run lint:simdata`（UNION 列数、派生表别名、INSERT 值个数）。
5. **更新本文档**：在「2. 版本记录」追加一行，并补充受影响的字段说明。
6. **回归验证**：在真实库重新执行 `simdata/*.sql`，确认无 `Unknown column`。

> 只改数据（种子、仿真行）不改结构的，无需更新本文件，但仍需跑 `schema:check` 与 `lint:simdata`。

## 2. 版本记录

| 迁移文件 | 影响表 | 变更类型 | 摘要 |
| --- | --- | --- | --- |
| `005_p2_ext.sql` | `ops_donghuan_battery` | 建表 | 电池健康与寿命预测：`capacity_rate` / `internal_resistance` / `health_score` / `remaining_days` / `predict_time` / `status` |
| `018_power_module.sql` | `ops_donghuan_point` | 加列 | `meter_role` / `load_class` / `rated_value` / `dead_band` / `stale_sec` / `remark` |
| `018_power_module.sql` | `ops_donghuan_power` | 加列 | `circuit_type` / `rated_current` / `rated_power` / `redundancy_group` / `phase` / `parent_asset_id` / `location_cabinet` |
| `018_power_module.sql` | `ops_donghuan_battery` | 加列 | `soh_version`（SOH 算法版本）、`soh_detail_json`（SOH 扣分明细 JSON） |
| `018_power_module.sql` | `ops_power_event` / `ops_power_control` | 建表 | 电源事件与操作控制（`event_no`、`target_key`、`approve_time` 等） |
| `019_algo_governance.sql` | `algo_asset` | 建表 | 算法治理扩展（1:1 `ops_model`）：`risk_level` / `exec_mode` / `lifecycle_status` / 四元组字段 |
| `019_algo_governance.sql` | `algo_package` | 建表 | 算法包与环境基线：`manifest_json` / `runtime_type` / `requirements_checksum` / `sbom_json` / `verify_status` |
| `019_algo_governance.sql` | `algo_gate_rule` / `algo_gate_run` | 建表 | 门禁规则（`compare_op`、`required_flag` 避保留字）与门禁执行记录（`checks_json`、`result`） |
| `019_algo_governance.sql` | `algo_approval` / `algo_release` / `algo_shadow_compare` | 建表 | 双人复核审批、发布轨迹（不存 ratio，引用 `ops_gray_rule`）、影子对比 |
| `019_algo_governance.sql` | `algo_explain` / `algo_dataset_split` | 建表 | 可解释归因留存；数据集划分（绑定表，无 `deleted`，唯一键 `dataset_id + sample_key`） |
| `020_algo_seed_gate.sql` | `algo_gate_rule` | 种子 | 七类门禁基线 10 条规则（`G-UNIT-*` / `G-ACC-80` / `G-RECALL-75` / `G-FPR-15` / `G-ROBUST-0` / `G-BOUND-0` / `G-P95-500` / `G-SBOM-COMPLETE` / `G-EXP-TOP3`） |
| `014_seed_algo_permission.sql`（治理库） | `dg_sys_permission` / `dg_sys_role_perm` | 种子 | 新增 `algo:read` / `algo:write` / `algo:execute` / `algo:export` 及四角色映射 |
| `019_seed_power_rules.sql` / `020_power_risk_runbooks.sql` | `ops_alert_rule` 等 | 仅数据 | 电源告警规则、风险处置剧本种子，无结构变化 |
| `simdata/*.sql` 对齐 | 多表 | 仅数据 | 仿真数据集按实际 DDL 修正列映射（详见第 3 节），无结构变化 |

## 3. 重点：`ops_donghuan_battery` 字段演进

### 3.1 当前完整字段（快照基线 2026-12-02）

```text
id, asset_id, battery_code, battery_name, install_time, design_life_years,
cycle_count, capacity_rate, internal_resistance, health_score, remaining_days,
predict_time, status, create_time, update_time, create_by, update_by, deleted,
soh_version, soh_detail_json
```

- `health_score`：综合健康分 0~100，由 SOH 算法得出（容量 60% + 循环 20% + 役龄 20% − 内阻惩罚）；
- `capacity_rate`：健康容量百分比，是 SOH 计算的输入，不是最终健康分；
- `soh_version`：算法版本号，随结果落库，便于追溯口径变化；
- `soh_detail_json`：扣分明细（`{capacity, cycle, age, resistance}` 等），结果页展示扣分项必须读取该列；
- `status`：`normal` / `warning` / `critical`，供列表筛选与告警联动。

### 3.2 已废弃 / 易错字段名

仿真数据与早期设计稿曾使用以下字段名，均**不存在于实际 DDL**，已修正：

| 旧写法（错误） | 实际字段（正确） | 说明 |
| --- | --- | --- |
| `soh_pct` | `health_score` | SOH 百分比统一落 `health_score`，无 `soh_pct` 列 |
| `soh` | `health_score` | 同上 |
| `capacity_pct` | `capacity_rate` | 容量衰减率字段名 |
| `battery_status` | `status` | 状态枚举 `normal/warning/critical` |

> 接口层（`server/power/engines/power-battery.js`）对外返回 `healthScore` / `capacityRate` / `sohVersion` / `sohDetail`，与列名一一对应。

### 3.3 相关表字段对照（电源模块）

| 表 | 关键字段 | 备注 |
| --- | --- | --- |
| `ops_donghuan_point` | `point_code` / `point_type` / `value_num` / `collect_time` / `meter_role` / `load_class` / `rated_value` / `dead_band` / `stale_sec` | 测点值直接存本表，无独立历史表 |
| `ops_donghuan_power` | `circuit_code` / `circuit_name` / `circuit_type` / `rated_current` / `rated_power` / `redundancy_group` / `phase` / `parent_asset_id` / `location_cabinet` | 回路台账 |
| `ops_power_event` | `event_no`（非 `event_code`）/ `event_type` / `event_level` / `source` / `before_value` / `after_value` / `event_time` | 事件来源列名为 `source` |
| `ops_power_control` | `target_key`（非 `target_code`）/ `asset_id` / `approve_time`（非 `approval_time`）/ `risk_level` / `result` | 无 `request_time` / `finish_time` / `error_code` |

## 4. 校验命令与当前基线

```bash
# 1) 结构变更后刷新快照
npm run schema:dump

# 2) 用快照校验 simdata/*.sql 的 INSERT 列清单
npm run schema:check

# 3) 直接读实时库校验（跳过快照）
node scripts/simdata-schema-check.js --check --live

# 4) UNION / 派生表别名 / INSERT 值个数 Lint
npm run lint:simdata
```

连接信息：`OPS_DB_*` 优先，回退 `DG_DB_*`；未配置时默认 `127.0.0.1:3306`，并自动尝试 Docker 映射端口 `13306`（账号 `itop`）。

当前基线（2026-12-02）：

- 快照文件：`simdata/.schema-snapshot.json`
- `schema:check`：7 个 SQL 文件、183 条 INSERT，0 处不匹配
- `lint:simdata`：7 个文件全部通过，0 处问题
