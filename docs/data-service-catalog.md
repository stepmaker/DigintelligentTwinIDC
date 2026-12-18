# 数据服务目录

> 依据：GB/T 43208.2—2025 §7.6、§8.1–8.2（资产化与服务供给）
> 平台基线：《数智孪生数据中心运维研发平台实开发实施方案》v1.5 §4.2.1、§5.2
> 数据表：`dg_service_catalog`、`dg_service_sla`、`dg_service_metric`
> 页面：`/governance/system/service-catalog`
> 版本：v1.0　编制日期：2026-11-27

---

## 1. 定位

数据服务目录登记「以何种方式、面向谁、按什么 SLA 提供哪些数据」。服务是数据资产的对外契约，必须配置 SLA、限流、降级、容灾与调用度量。

---

## 2. 服务清单（示例）

| 服务编码 | 服务名称 | 类型 | 关联资产 | 提供方 | 消费范围 | 状态 |
|---|---|---|---|---|---|---|
| SVC_ASSET_QUERY | 资产查询服务 | api | DA_DEVICE_MASTER | 数据平台组 | 运维门户 | 在线 |
| SVC_LEDGER_EXPORT | 台账导出服务 | file | DA_ASSET_LEDGER | 数据平台组 | 管理员 | 在线 |
| SVC_ALERT_SUBSCRIBE | 告警订阅推送 | subscription | DA_ALERT_RECORD | 运维平台组 | 监控大屏 | 在线 |
| SVC_METRIC_QUERY | 指标趋势查询 | query | DA_METRIC_SERIES | 运维平台组 | 运维门户 | 在线 |
| SVC_QUALITY_REPORT | 质量周报服务 | file | DA_QUALITY_RESULT | 数据治理组 | 管理层 | 在线 |

---

## 3. SLA 配置模板

| 配置项 | 字段 | 建议值 |
|---|---|---|
| 可用性目标 | `availability_target` | 99.900%（核心 99.950%） |
| 响应时间目标 | `response_ms` | 500ms（查询类）、3000ms（导出类） |
| 错误率目标 | `error_rate_target` | ≤1.000% |
| 服务窗口 | `support_window` | 7x24 |
| 限流 QPS | `throttle_qps` | 200（0 表示不限流） |
| 限流突刺 | `throttle_burst` | 400 |
| 降级策略 | `degrade_strategy` | 返回缓存快照 / 只读降级 |
| 降级阈值 | `degrade_threshold` | 错误率 > 5% 持续 3 分钟 |
| 容灾等级 | `dr_level` | 同城双活 / 主备 |
| 容灾策略 | `dr_strategy` | 双机房主备切换 |

> 每个服务最多一条有效 SLA（唯一键 `service_id + deleted`）。

---

## 4. 调用度量

按「服务 + 统计日期」登记，唯一键 `service_id + stat_date`，重复登记按 upsert 更新。

| 指标 | 字段 | 计算口径 |
|---|---|---|
| 调用次数 | `call_count` | 当日请求总数 |
| 成功次数 | `success_count` | HTTP 2xx 且业务成功 |
| 失败次数 | `fail_count` | 非 2xx 或业务失败 |
| 平均延迟 | `avg_latency_ms` | 平均响应时间 |
| P95 延迟 | `p95_latency_ms` | 95 分位响应时间 |
| 限流拒绝 | `throttled_count` | 被限流拒绝的请求数 |
| 降级次数 | `degrade_count` | 触发降级的次数 |

派生指标：

- 成功率 = `success_count / call_count`；目标 ≥ 1 − `error_rate_target`。
- 可用性 = 1 − 不可用分钟 / 统计分钟；目标 ≥ `availability_target`。
- 限流率 = `throttled_count / (call_count + throttled_count)`，用于容量规划。

---

## 5. 治理要求

1. **上线前**：服务必须在目录登记并提供 SLA；无 SLA 不得对外发布。
2. **限流**：`throttle_qps = 0` 视为不限流，仅允许内部低风险查询服务使用。
3. **降级**：必须声明降级策略与阈值，降级发生时记录 `degrade_count`。
4. **容灾**：L3/L4 资产相关服务必须具备容灾等级与策略。
5. **度量**：每日汇总调用度量，纳入运维自监控告警（失败率、P95、限流率）。

---

## 6. 接口与页面

- 页面：`/governance/system/service-catalog`
  - 「服务目录与 SLA」页签：服务 CRUD + SLA 配置。
  - 「调用度量」页签：按服务筛选度量，登记/更新日度量。
- 接口：
  - `/api/governance/v1/service-catalog`
  - `/api/governance/v1/service-slas`
  - `/api/governance/v1/service-metrics`
- 审计：写操作写入 `dg_change_record` 与 `dg_operation_log`。

---

## 7. 验收口径

- [x] 服务目录可写可查，编码唯一。
- [x] 每个在线服务可配置 SLA（可用性、响应、错误率、限流、降级、容灾）。
- [x] 同一服务仅一条有效 SLA。
- [x] 调用度量按日 upsert，可查询成功/失败/延迟/限流/降级。
- [x] 治理首页可看到服务总数、在线数与 SLA 覆盖率。
