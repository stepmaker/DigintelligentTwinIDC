# 数据资产目录

> 依据：GB/T 43208.2—2025 §7.6、§8.1–8.2（资产化与服务供给）
> 平台基线：《数智孪生数据中心运维研发平台实开发实施方案》v1.5 §4.2.1
> 数据表：`dg_data_asset`　页面：`/governance/system/asset-catalog`
> 版本：v1.0　编制日期：2026-11-27

---

## 1. 定位

数据资产目录回答「有哪些数据资产、归谁负责、如何确权、价值几何、如何供给」。它是资源（元数据/资产台账）向**可管理、可估值、可服务**的资产转化的登记簿。

与既有表的关系：

- `dg_metadata` / `dg_asset`：技术元数据与归一化资产（资源层）。
- `dg_data_asset`：资产层，登记责任、确权、分级、估值。
- `dg_service_catalog`：服务层，将资产封装为可消费的数据服务（见《数据服务目录》）。

---

## 2. 资产要素

| 要素 | 字段 | 说明 |
|---|---|---|
| 资产编码 | `asset_code` | 唯一，建议 `DA_` 前缀 |
| 资产名称 | `asset_name` | 业务可读名称 |
| 对应实体 | `entity_code` | datacenter/cabinet/device/server/network_device |
| 数据域 | `data_domain` | 如 CMDB、监控、工单 |
| 责任人 | `owner` | 必填，资产确权第一责任人 |
| 归属部门 | `owner_dept` | |
| 来源系统 | `source_system` | itop、3D 资产库等 |
| 数据分级 | `data_level` | L1 公开 / L2 内部 / L3 敏感 / L4 核心 |
| 共享方式 | `share_type` | public / internal / restricted / forbidden |
| 估值方法 | `value_method` | cost 成本法 / market 市场法 / income 收益法 |
| 估值金额/单位 | `value_amount` / `value_unit` | |
| 更新频率 | `update_frequency` | 实时、每日、每周 |
| 数据量 | `volume_rows` | 行/条 |
| 状态 | `status` | 1 启用 / 0 停用 |

> 确权原则：每个资产必须有唯一责任人；L3/L4 资产须同时登记脱敏策略（见 `dg_data_class`）。

---

## 3. 初始资产目录（示例）

| 资产编码 | 资产名称 | 实体 | 数据域 | 责任人 | 分级 | 共享方式 | 更新频率 |
|---|---|---|---|---|---|---|---|
| DA_DATACENTER_MASTER | 机房主数据 | datacenter | CMDB | 机房管理员 | L2 | internal | 每日 |
| DA_CABINET_MASTER | 机柜主数据 | cabinet | CMDB | 机房管理员 | L2 | internal | 每日 |
| DA_DEVICE_MASTER | 设备主数据 | device | CMDB | 资产管理员 | L3 | restricted | 每日 |
| DA_SERVER_MASTER | 服务器资产主数据 | server | CMDB | 系统管理员 | L3 | restricted | 每日 |
| DA_NETWORK_MASTER | 网络设备资产主数据 | network_device | CMDB | 网络管理员 | L3 | restricted | 每日 |
| DA_ASSET_LEDGER | 资产台账快照 | device | 台账 | 数据管家 | L2 | internal | 每日 |
| DA_QUALITY_RESULT | 数据质量结果 | device | 质量 | 数据管家 | L2 | internal | 每次质检 |
| DA_ALERT_RECORD | 告警记录 | device | 监控 | 运维值班 | L2 | internal | 实时 |
| DA_WORKORDER | 工单记录 | — | ITSM | 服务台 | L3 | restricted | 实时 |
| DA_METRIC_SERIES | 指标时序 | device | 监控 | 运维值班 | L2 | internal | 实时 |

> 分级说明：含管理 IP、负责人、序列号等可定位到具体设备的资产默认 L3；聚合统计类数据可降为 L2；涉及账号/口令/密钥的字段为 L4 且禁止导出。

---

## 4. 维护流程

1. **登记**：新增资产由数据管家在「数据资产目录」页面登记，指定责任人与分级。
2. **确权**：责任人确认资产范围、来源系统与更新频率，L3/L4 同步登记脱敏策略。
3. **估值**：季度按成本法/市场法/收益法更新 `value_method` 与 `value_amount`。
4. **复核**：部门负责人与治理办公室季度复核，变更留痕于 `dg_change_record`（`biz_type=data_asset`）。
5. **退役**：资产停用须在「生命周期归档」登记退役记录，保留审计索引与快照。

---

## 5. 接口与页面

- 页面：`/governance/system/asset-catalog`（查询、筛选、创建、编辑、软删除）。
- 接口：
  - `GET /api/governance/v1/data-assets`
  - `POST /api/governance/v1/data-assets`
  - `PUT /api/governance/v1/data-assets/:id`
  - `DELETE /api/governance/v1/data-assets/:id`
- 审计：所有写操作写入 `dg_change_record` 与 `dg_operation_log`。

---

## 6. 验收口径

- [x] 资产目录表 `dg_data_asset` 可写可查，编码唯一。
- [x] 每个资产有责任人与分级。
- [x] L3/L4 资产与分类分级条目关联可追溯。
- [x] 资产估值要素（方法、金额、单位）可登记。
- [x] 目录变更全部进入变更审计。
