# I2 诊断与预测交付记录

依据《数智孪生数据中心运维研发平台实开发实施方案》I2（智能诊断与预测）实现，覆盖拓扑质量、根因定位（RCA）、影响面分析、容量预测、部件故障预测、告警证据链与 3D 呈现。

## 1. 交付内容

| 能力 | 实现 |
|---|---|
| 拓扑质量 | [topology-graph.js](../server/ops/engines/topology-graph.js)：覆盖率、孤儿、依赖环、机柜归属；质量分 = 0.6×覆盖率 + 0.25×归属率 + 0.15×(1-环路惩罚) |
| 根因定位 | [rca.js](../server/ops/engines/rca.js)：沿 depend/contain 上溯 + 同窗告警/异常相关性 + 域先验；每条候选带路径、信号与置信度 |
| 影响面 | [impact.js](../server/ops/engines/impact.js)：下游传播 → 业务服务/租户，等级取最高关键度 |
| 容量预测 | [capacity.js](../server/ops/engines/capacity.js)：线性/指数拟合、R²、阈值穿越日期、95% 置信区间；样本不足返回 `insufficient` |
| 部件预测 | 同上：磁盘/电源/光模块劣化趋势、风险分、预计剩余天数；可叠加坏盘事件证据 |
| 效果评估 | [evaluation.js](../server/ops/engines/evaluation.js)：冻结评估集计算 Top3 命中、影响面召回、容量误差、部件准确率与证据完整率 |
| 编排与落库 | [diagnosis.js](../server/ops/engines/diagnosis.js)、[012_i2_diagnosis.sql](../server/ops/sql/012_i2_diagnosis.sql) |
| API | [modules/diagnosis.js](../server/ops/modules/diagnosis.js)，读接口 `ops:read`，写接口 `ops:write` |
| 告警证据链 | `/alerts/:id/evidence` 新增 `rca`（Top3 + 证据完整率）与 `impact`（等级/资产/服务/租户） |
| 前端 | [诊断与预测页](../src/pages/Ops/Diagnosis/index.tsx)、[告警证据抽屉](../src/pages/AlertCenter/index.tsx)、[3D 诊断图层](../src/components/3d/DiagnosisOverlay.tsx) |

## 2. 数据表（012）

- `ops_diagnosis_run`：统一运行记录（rca/impact/capacity/part/topology/evaluate）
- `ops_rca_result`：Top-N 候选、得分、路径与信号
- `ops_impact_run`：影响面快照（资产/服务/租户/等级）
- `ops_capacity_forecast`：容量预测快照（每资产+指标唯一）
- `ops_part_failure_forecast`：部件预测快照（资产+部件+指标唯一）
- `ops_topology_quality`：拓扑质量历史快照

全部 DDL `IF NOT EXISTS`，迁移记录写入 `ops_schema_version`；012 已纳入启动迁移。

## 3. API 摘要

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/diagnosis/summary` | 汇总：拓扑分、告警/异常、容量与部件风险、最近评估、运行记录 |
| GET/POST | `/diagnosis/topology-quality`、`/check` | 读取/执行拓扑质量检查 |
| GET/POST | `/diagnosis/rca`、`/rca/run` | 计算（不落库）/落库 RCA |
| GET/POST | `/diagnosis/impact`、`/impact/run` | 计算/落库影响面 |
| GET/POST | `/diagnosis/capacity`、`/capacity/forecast` | 查询/执行容量预测 |
| GET/POST | `/diagnosis/part-failure`、`/part-failure/predict` | 查询/执行部件预测 |
| GET/POST/DELETE | `/diagnosis/service-map` | 服务映射查询/批量 upsert/软删除 |
| POST | `/diagnosis/evaluate` | 基于冻结评估集计算 I2 验收指标 |
| GET | `/diagnosis/runs` | 最近运行记录 |
| GET | `/diagnosis/space-overlay` | 3D 告警簇、容量压力、影响机柜 |

## 4. 安全与回退

- 所有 POST/DELETE 需 `ops:write`，viewer 返回 `OPS-4030`；
- 预测与评估不写任何演示结论：无数据时 `status=insufficient`，评估无样本时 `pass=false`；
- 3D 图层默认关闭，开启仅拉取 `/diagnosis/space-overlay`，不影响现有温度热力图与交互；
- 诊断结果全部保留证据字段（路径、信号、样本数、模型 R²、置信区间），可追溯。

## 5. 测试证据

| 命令 | 结果 |
|---|---|
| `npm run test:i2` | 14/14 通过（拓扑、RCA、影响面、容量、部件、指标口径） |
| `npm run test:i2:db` | 12/12 通过（全新 `itop_ops_i2_test`，001→012 迁移） |
| `npm run test:i0:db` | 12/12 通过（存量测试库补跑 012） |
| `npm run test:i1:db` | 11/11 通过（含告警证据链扩展回归） |
| `npm run test:ops:db` | 11/11 通过 |
| 全部运维单测（13 文件串行） | 152/152 通过 |
| `npm run tsc` | 通过 |
| `npm run biome:lint` | 通过（仅 2 个既有 Governance 警告） |

集成测试覆盖：迁移幂等、权限、拓扑质量落库、RCA 根因命中与证据、影响面服务/租户、容量穿越日期/CI、部件风险、服务映射 CRUD、告警证据链、3D 空间聚合、冻结评估集指标达标、无样本时 `insufficient`。

### 浏览器验收（仅测试库）

使用 `itop_ops_i2_test` 写入 UI-SW-1 / UI-SRV-1 拓扑、2 条告警、容量与部件趋势、服务映射与冻结评估集，以 admin 登录 `http://127.0.0.1:8001` 验收：

| 页面/操作 | 结果 |
|---|---|
| `/ops/diagnosis` 拓扑质量 | 质量分 88.0、覆盖率 80%、孤儿 1（UI-ORPHAN-1）、无环路 |
| 根因定位（告警 8） | 第一名 UI 核心交换机，上游 1 跳，证据完整率 100% |
| 影响分析（UI-SW-1） | 等级 critical，影响资产 3，业务服务 2，租户 2 |
| 容量预测 | UI-SRV-1 disk_usage 当前 67.8、阈值 85、预计 2027-02-20 穿越（86 天）、R²=1 |
| 部件预测 | UI-SRV-1 磁盘健康度 71/60，风险 79.8，预计 11 天，warning |
| 效果评估 | 5 项指标均 100%，判定“全部指标达标”（仅测试集） |
| 告警中心「证据」 | 展示“根因推测（拓扑 RCA）”与“业务影响”，无报错 |
| 3D「诊断」图层 | 开关可用，`/diagnosis/space-overlay` 返回 200，无崩溃 |

3D 图层按业务机柜编码映射 3D 机柜；测试库的 `UI-CAB` 未在 IDC 布局中建模，因此仅验证开关与接口，空间标记的可见性需在真实机柜编码一致的环境复核。

## 6. 验收现状（如实说明）

本阶段验证的是**机制与口径正确性**。方案 I2 的业务验收指标（RCA Top3 ≥80%、影响面召回 ≥90%、容量提前 ≥30 天且误差 ≤15%、部件提前 ≥7 天且准确率 ≥80%）只有在**冻结的真实历史评估集**上运行 `/diagnosis/evaluate` 才能判定。

当前正式库尚未积累 30 天以上真实指标/告警，也没有冻结的 S-03–S-06 历史样本，因此：

- 不得宣称上述业务指标已达标；
- 测试库中的 12/12 通过仅证明评估器与各引擎在受控样本下按口径工作，不能替代生产验收；
- 进入 I3 前需：补齐真实拓扑与依赖、接入历史告警/指标、冻结评估集并运行 `/diagnosis/evaluate`，留存通过报告与样本校验和。

## 7. 复现命令

```bash
# 纯计算
npm run test:i2

# 真实库（需 MySQL，库名必须以 _test 结尾）
npm run test:i2:db

# 手动验证
curl -H 'X-DG-User: admin' -H 'X-DG-Role: admin' http://127.0.0.1:8008/api/ops/v1/diagnosis/summary
curl -X POST -H 'X-DG-User: admin' -H 'X-DG-Role: admin' -H 'content-type: application/json' \
  -d '{"alertId":1}' http://127.0.0.1:8008/api/ops/v1/diagnosis/rca/run
```
