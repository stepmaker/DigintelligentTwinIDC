# I1 感知增强：交付及验证记录

更新时间：2026-11-26。依据《数智孪生数据中心运维研发平台实开发实施方案》I1（动态基线、异常检测、告警聚合、日志接入、告警证据、灰度回退）。

## 1. 开发交付

| 编号 | 能力 | 落点 |
|---|---|---|
| I1-1 | 动态基线：星期/时段分桶，移动中位数 + EWMA + 3σ | `server/ops/engines/baseline.js` |
| I1-2 | 异常检测：偏离度、置信度、持续时长、可解释证据 | `server/ops/engines/anomaly.js` |
| I1-3 | 告警聚合：时间窗 + 拓扑 + 指纹，根/子收敛与静默 | `perception.aggregateAlerts` |
| I1-4 | 日志接入：syslog 解析、模板归并、级别/关键字、CI 关联、去重 | `server/ops/engines/log-ingest.js` |
| I1-5 | 告警证据：基线、阈值、邻接告警、相似案例、关联异常 | `GET /api/ops/v1/alerts/:id/evidence` |
| I1-6 | 灰度与回退：global/机房级 off/shadow/on，`off` 一键回退规则基线 | `ops_ai_rollout`、`/perception/rollout` |

### 数据与安全边界

- 新迁移 `011_i1_perception.sql`：基线、异常、灰度、日志模板、日志事件、运行记录六张表；全部 DDL `IF NOT EXISTS`、种子 `INSERT IGNORE`，可安全重试。
- 默认 **shadow**：产出异常并展示，但不自动生成告警；`on` 时仅对达到持续时长与置信度的异常生成告警。
- `off`：不读基线、不写异常、不聚合，规则基线主链路不受影响。
- AI 承接规则 `AI-BASELINE` 的 `status=0`，不会被规则引擎当作普通规则评估，只作为异常告警的 `rule_id` 承接者。
- 异常按 `asset_id + metric_code` 维持一条活跃记录；恢复后自动关闭，再次异常会新建记录。
- 日志按模板归并，相同原文在去重窗口内只入库一条；级别与关键字用于检索和证据。

### API

```
GET    /perception/summary              概览、检测时延 SLA、灰度状态
GET    /perception/anomalies            异常列表（active/severity/runMode 过滤）
POST   /perception/anomalies/scan       立即扫描
POST   /perception/anomalies/:id/ack    确认异常
POST   /perception/alerts/aggregate     执行拓扑聚合并静默子告警
GET    /perception/baselines            基线列表
POST   /perception/baselines/compute    计算基线（资产/指标至少一个）
GET    /perception/logs                 日志事件
GET    /perception/log-templates        模板归并结果
POST   /perception/logs/ingest          批量接入日志（≤500 行）
GET    /perception/rollout              灰度列表
PUT    /perception/rollout              一键切换 off/shadow/on（支持按机房）
GET    /perception/runs                 最近运行记录
GET    /alerts/:id/evidence             告警证据面板
```

### 前端

- `/ops/perception`：异常检测、动态基线、日志接入、灰度与回退四个页签。
- 告警中心新增「证据」抽屉：展示动态基线区间、阈值口径、关联异常、邻接告警、相似案例和当前灰度。
- 调度器每轮在规则告警评估后执行一次感知周期（异常扫描 + 拓扑聚合）；基线按 `OPS_AI_BASELINE_REFRESH_HOURS` 周期刷新。

## 2. 自动化验证

| 验证 | 结果 |
|---|---|
| `npm run test:i1` | 16/16 通过：分桶、EWMA、3σ、零方差兜底、样本不足、异常时段合并、模板归并、级别与 CI 关联 |
| `npm run test:i1:db` | 11/11 通过：迁移幂等、权限、基线落库、shadow 不告警、on 升级告警、证据、拓扑聚合、日志去重、机房/全局 off 回退、SLA 汇总 |
| 基线计算 | 2800 个 5 分钟点 → 按星期+小时分桶；中位数约 50，上/下界与置信度落库 |
| 检测时延 | 集成测试中断言 `detectLatencyMs ≤ 60000`，汇总 `withinSla=true` |
| 回退 | global 与机房级 `off` 均使 `produced=0`，健康检查仍为 `service=ok, db=ok` |
| `npm run tsc` | 通过 |
| `npm run biome:lint` | 通过；仅有 2 个既有 Governance 未使用导入警告 |

Windows 上并行 Vitest fork 仍可能出现 worker 启动超时，建议使用 `--no-file-parallelism --pool=forks` 串行执行。

## 3. 验收指标现状

方案要求 I1 达到：告警量下降 ≥40%、误报率 ≤15%、已知故障检出率 ≥90%、异常产生到展示 ≤60s，并且关闭模型后自动回退规则基线且主链路正常。

- **机制已验证**：基线、异常、聚合静默、灰度回退、检测时延 SLA 均通过真实 MySQL 集成测试。
- **业务指标尚不能宣称达标**：当前正式库指标历史为 0 条（I0 门禁仍未通过），没有可对比的基线期与优化期告警量，也没有真实误报/漏报标注。测试数据只能证明功能正确，不能替代生产验收。

进入 I2 前需在真实环境完成：

1. 持续采集 ≥30 天指标、告警与配置历史，冻结 I0 评估集；
2. 用冻结评估集统计告警量、误报率与已知故障检出率，形成 I1 前后对比报告；
3. 先在单机房 `shadow` 观察，再按机房切 `on`；保留 `off` 一键回退演练记录；
4. 将 `AI-BASELINE` 阈值、持续时长与置信度按实际噪音调优，并留痕。

## 4. 浏览器验收（仅测试库）

在 `itop_ops_i1_test` 中写入资产 `DEMO-I1`（同机柜 `DEMO-I1-B/C`）的 10 天 5 分钟指标、169 个基线桶、1 条活跃异常、2 条日志模板与同机柜告警，然后以 admin 登录前端 `http://127.0.0.1:8001` 验收：

| 页面 | 结果 |
|---|---|
| `/ops/perception` | 标题“智能感知”，四个页签均在；统计条显示活跃异常 1、基线 169、24h 日志 2；异常表出现 `srv-i1-ui`（DEMO-I1），无错误提示 |
| `/ops/alert` | 列表出现 `srv-i1-ui` 的 critical 告警；点击「证据」抽屉展示动态基线、阈值口径、当前灰度与关联异常；无报错 |

验收后灰度已恢复为 `shadow`（`minConfidence=0.6`），该批数据仅存在于测试库，不代表生产历史。

## 5. 复现命令

```powershell
npm run test:i1
docker compose -p digitaltwindatacenter up -d --wait itop-db
npm run test:i1:db
npm run test:ops -- --no-file-parallelism --pool=forks
npm run tsc
npm run biome:lint
```

> `test:i1:db` 默认使用 `itop_ops_i1_test`，并要求库名以 `_test` 结尾；首次执行前需创建该库并授权给 `itop` 用户。
