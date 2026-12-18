# §10.1–§10.6 系统化验收报告

- 生成时间：2026-11-27T04:26:59.575Z
- 数据库：治理 `itop_dg_test` / 运维 `itop_ops_test`
- 阶段：static, unit, db, dataset, quality, api, metrics
- 结论：**FAIL**

## 10.1 分层执行

| 阶段 | 耗时 | 摘要 |
|---|---|---|
| static | 200.1s | {"tsc":0,"biome":0} |
| unit | 559.8s | {"opsExitCode":0} |
| db | 2478.0s | {"governance":1,"ops":{"test:ops:db":0,"test:i0:db":0,"test:i1:db":0,"test:i2:db":0,"test:i3:db":0,"test:i4:db":0}} |
| dataset | 0.6s | {"governance":{"cabinet":38,"datacenter":3,"device":68},"ops":{"datacenter":3,"cabinet":36,"device":60}} |
| quality | 0.3s | [{"jobCode":"ACC10_QJ_DEVICE","score":89.71,"total":68,"pass":61,"fail":7,"issues":7,"byRule":{"required":2,"unique":1,"range":2,"regex":2},"rules":[{"ruleCode" |
| api | 7.4s | {"total":17,"passed":17} |
| metrics | 0.0s | {"operations":{"window":{"start":"2026-10-28 12:26:59","end":"2026-11-27 12:27:00"},"sceneCode":null,"l01":{"label":"L-01 事件闭环率","total":0,"closed":0,"rate":nul |

| 套件 | 结果 | 耗时 | 日志 |
|---|---|---|---|
| tsc | PASS | 161.1s | testdata\acceptance-10\report\logs\tsc.log |
| biome | PASS | 39.0s | testdata\acceptance-10\report\logs\biome.log |
| unit-ops | PASS | 559.8s | testdata\acceptance-10\report\logs\unit-ops.log |
| db-governance | FAIL(1) | 2127.3s | testdata\acceptance-10\report\logs\db-governance.log |
| db-test-ops-db | PASS | 57.3s | testdata\acceptance-10\report\logs\db-test-ops-db.log |
| db-test-i0-db | PASS | 54.1s | testdata\acceptance-10\report\logs\db-test-i0-db.log |
| db-test-i1-db | PASS | 62.2s | testdata\acceptance-10\report\logs\db-test-i1-db.log |
| db-test-i2-db | PASS | 59.5s | testdata\acceptance-10\report\logs\db-test-i2-db.log |
| db-test-i3-db | PASS | 60.5s | testdata\acceptance-10\report\logs\db-test-i3-db.log |
| db-test-i4-db | PASS | 53.9s | testdata\acceptance-10\report\logs\db-test-i4-db.log |

## 10.3 回归红线

| 红线项 | 结果 |
|---|---|
| 静态检查（tsc） | PASS |
| 静态检查（biome） | PASS |
| 运维单元/接口回归（test:ops） | PASS |
| 治理真实库（test:db） | FAIL |
| 运维真实库（I0–I4 + ops 集成） | PASS |

## 10.5 数据集校验

| 编号 | 校验项 | 期望 | 实际 | 结果 |
|---|---|---|---|---|
| DS-01 | 机房数量 | 3 | 3 | PASS |
| DS-02 | 每机房机柜数 ≥10 | 3 个机房 × ≥12 | DC-ACCA:12,DC-ACCB:12,DC-ACCC:12 | PASS |
| DS-03 | 设备数量 50–1000 | 50–1000 | 60 | PASS |
| DS-04-required | 脏数据规则 required ≥2 | ≥2 | 2 | PASS |
| DS-04-unique | 脏数据规则 unique ≥2 | ≥2 | 2 | PASS |
| DS-04-range | 脏数据规则 range ≥2 | ≥2 | 2 | PASS |
| DS-04-regex | 脏数据规则 regex ≥2 | ≥2 | 2 | PASS |
| DS-04-cross_source | 脏数据规则 cross_source ≥2 | ≥2 | 2 | PASS |
| DS-05 | 唯一性脏数据成对存在 | ≥1 组 | 1 | PASS |
| DS-06 | 质量任务（设备/机柜） | 2 | 2 | PASS |
| DS-07 | 指标模板 ≥5 | ≥5 | 6 | PASS |
| DS-08 | 告警规则 ≥5 且含持续时长+作用域 | 规则 ≥5；带作用域且 duration>0 ≥5 | 规则 6；带作用域 5 | PASS |
| DS-09 | 采集源覆盖 ≥3 域、任务 ≥3 | 3 域 / 3 任务 | 3 域 / 4 任务 | PASS |
| DS-10 | Runbook ≥3 且验收资产有服务映射 | Runbook ≥3；映射 ≥3 | Runbook 3；映射 3 | PASS |
| DS-11 | XC-01 dg_asset ↔ ops_asset_ref 抽样一致 | 5/5 | 5/5 | PASS |
| DS-12 | 工单夹具三类各 ≥3 | 3 类 × ≥3 | 3 类 / 9 条 | PASS |
| DS-01（幂等复验） | 机房数量 | 3 | 3 | PASS |
| DS-02（幂等复验） | 每机房机柜数 ≥10 | 3 个机房 × ≥12 | DC-ACCA:12,DC-ACCB:12,DC-ACCC:12 | PASS |
| DS-03（幂等复验） | 设备数量 50–1000 | 50–1000 | 60 | PASS |
| DS-04-required（幂等复验） | 脏数据规则 required ≥2 | ≥2 | 2 | PASS |
| DS-04-unique（幂等复验） | 脏数据规则 unique ≥2 | ≥2 | 2 | PASS |
| DS-04-range（幂等复验） | 脏数据规则 range ≥2 | ≥2 | 2 | PASS |
| DS-04-regex（幂等复验） | 脏数据规则 regex ≥2 | ≥2 | 2 | PASS |
| DS-04-cross_source（幂等复验） | 脏数据规则 cross_source ≥2 | ≥2 | 2 | PASS |
| DS-05（幂等复验） | 唯一性脏数据成对存在 | ≥1 组 | 1 | PASS |
| DS-06（幂等复验） | 质量任务（设备/机柜） | 2 | 2 | PASS |
| DS-07（幂等复验） | 指标模板 ≥5 | ≥5 | 6 | PASS |
| DS-08（幂等复验） | 告警规则 ≥5 且含持续时长+作用域 | 规则 ≥5；带作用域且 duration>0 ≥5 | 规则 6；带作用域 5 | PASS |
| DS-09（幂等复验） | 采集源覆盖 ≥3 域、任务 ≥3 | 3 域 / 3 任务 | 3 域 / 4 任务 | PASS |
| DS-10（幂等复验） | Runbook ≥3 且验收资产有服务映射 | Runbook ≥3；映射 ≥3 | Runbook 3；映射 3 | PASS |
| DS-11（幂等复验） | XC-01 dg_asset ↔ ops_asset_ref 抽样一致 | 5/5 | 5/5 | PASS |
| DS-12（幂等复验） | 工单夹具三类各 ≥3 | 3 类 × ≥3 | 3 类 / 9 条 | PASS |
| QL-ACC10_QJ_DEVICE-required | ACC10_QJ_DEVICE 命中 required 脏数据 | ≥1 | 2 | PASS |
| QL-ACC10_QJ_DEVICE-unique | ACC10_QJ_DEVICE 命中 unique 脏数据 | ≥1 | 1 | PASS |
| QL-ACC10_QJ_DEVICE-range | ACC10_QJ_DEVICE 命中 range 脏数据 | ≥1 | 2 | PASS |
| QL-ACC10_QJ_DEVICE-regex | ACC10_QJ_DEVICE 命中 regex 脏数据 | ≥1 | 2 | PASS |
| QL-ACC10_QJ_CABINET-cross_source | ACC10_QJ_CABINET 命中 cross_source 脏数据 | ≥1 | 2 | PASS |

## 10.2/10.4 用例覆盖

- 自动化：37；部分覆盖：11；手工：2；阻塞：5
- 阻塞项依赖 iTop / 离线 Docker / 3D 实时数据，未以测试数据冒充通过。

## 10.6 指标

| 编号 | 指标 | 值 | 来源 | 说明 |
|---|---|---|---|---|
| M-01 | 自动化处置率 | null（无有效样本） | ops_execution / ops_event | 测试库无真实自动执行样本时返回 null |
| M-02 | MTTR | null（无有效样本） | ops_event.verified_at - first_seen | 需基线期对照；当前值仅作演示，不判定降幅 |
| M-03 | 告警准确率 | null（无有效样本） | 告警复盘 | 缺少告警复盘标注 |
| M-04 | 告警量降幅 | null（无有效样本） | 告警 | 缺少基线期 |
| M-05 | 根因命中率 | null（无有效样本） | RCA/工单 | 缺少真实故障标注 |
| M-06 | 预测有效性 | null（无有效样本） | 预测/实际 | 缺少预测到期回验数据 |
| M-07 | 人均管理机柜数 | null（无有效样本） | 组织数据 | 测试库无运维人数 |
| M-08 | 夜间无人值守时长 | null（无有效样本） | 执行/工单 | 需生产连续运行 |
| M-09 | 自动执行可靠性 | {"total":0,"rollbackSuccess":0,"rollbackFailed":0} | ops_execution | 回退成功率在无回退样本时为 null |
| M-10 | 变更失败率 | null（无有效样本） | 工单 | 依赖 iTop 变更单 |
| M-11 | 数据服务可用性 | null（无有效样本） | 服务目录度量 | 缺少调用度量 |
| M-12 | 数据质量六性达标率 | 0.8 | dg_quality_result（规则得分 ≥95 视为达标） | 规则 4/5 |

## 接口用例

| 编号 | 场景 | 期望 | 实际 | 结果 |
|---|---|---|---|---|
| G-01 | 治理健康检查 | 200 | 200 | PASS |
| TC-01-LIST | 字典列表分页 | 200 | 200 | PASS |
| TC-02-LIST | 编码规范列表 | 200 | 200 | PASS |
| TC-03-LIST | 业务规则列表 | 200 | 200 | PASS |
| XC-01-LEDGER | 资产台账可查（验收数据集） | 200 | 200 | PASS |
| M-12-QUALITY | 质量任务列表 | 200 | 200 | PASS |
| TC-11-GOV | viewer 调治理写接口 | 403 | 403 | PASS |
| TC-404-GOV | 治理未知路由 | 404 | 404 | PASS |
| OC-HEALTH | 运维健康检查 | 200 | 200 | PASS |
| OC-11-TOPO | 拓扑关系查询（网络链路 + 自定义关系） | 200 | 200 | PASS |
| IC-RUNBOOK | Runbook 列表（3 个智能场景） | 200 | 200 | PASS |
| L-METRICS | L-01～L-07 指标接口 | 200 | 200 | PASS |
| I4-OVERVIEW | 自适应运营总览 | 200 | 200 | PASS |
| OC-03-EVENTS | 事件列表分页 | 200 | 200 | PASS |
| OC-15-OPS | viewer 调运维写接口 | 403 | 403 | PASS |
| OC-404-OPS | 运维未知路由 | 404 | 404 | PASS |
| IC-04 | 自动处置演练（dry-run 全链路） | 200 | 200 | PASS |