# §10.1–§10.6 系统化验收数据与执行包

本目录把方案第 10 章的「测试分层、用例矩阵、回归红线、演示脚本、验收数据、运营指标」落成可重复执行的数据集与执行器。

- 数据来源：`数智孪生数据中心运维研发平台实开发实施方案.md` §10.1–§10.6
- 数据隔离：全部记录以 `ACC10-` 前缀标识，可重复导入，不影响既有演示数据
- 默认库：治理 `itop_dg_test`、运维 `itop_ops_test`（均须以 `_test` 结尾）

## 目录

```
testdata/acceptance-10/
├── dataset.json                 数据集清单与校验期望（单一事实来源）
├── seed/
│   ├── 01_governance_dataset.sql  机房3 / 机柜36 / 设备60 / 脏数据 / 质量任务
│   └── 02_ops_dataset.sql         资产投影 / 告警规则 / 服务映射
├── fixtures/
│   ├── api-smoke.json             接口冒烟用例 + IC-04 dry-run 场景
│   └── workorders.json            三类工单各3条（iTop 创建载荷）
├── cases/
│   └── coverage.json              §10.2 用例矩阵 → 自动化/手工/阻塞映射
├── run-acceptance.mjs            执行器（数据集/质量/静态/接口/指标/单测/真实库）
└── report/                       执行产物（json/md/logs，运行后生成）
```

## 数据集内容（§10.5）

| 数据 | 数量 | 说明 |
|---|---|---|
| 机房 | 3 | DC-ACCA / DC-ACCB / DC-ACCC |
| 机柜 | 每机房 12，共 36 | 基础集，U 位为空（机柜不参与 U 位规则） |
| 设备 | 每机房 20，共 60 | U 位 1–20，管理 IP 10.20.x.y，SN 唯一 |
| 质量脏数据 | 每类规则 2 条 | required / unique / range / regex / cross_source |
| 质量任务 | 2 | `ACC10_QJ_DEVICE`、`ACC10_QJ_CABINET` |
| 指标模板 | ≥5（新增 5） | ACC10_CPU/MEM/DISK/TEMP/PORT |
| 采集源/任务 | 3 域 / 3 任务 | device、donghuan、network（新增 ACC10 源与任务） |
| 告警规则 | ≥5（新增 5） | 均含 `duration_sec > 0` 与作用域 |
| 服务映射 | 3 | SVC-ACC10-ORDER 三副本（支撑 I3 副本健康校验） |
| 工单夹具 | 3 类 × 3 | Incident / Change / UserRequest（需 iTop） |

## 用法

在 `3d-datacenter` 目录执行：

```bash
# 快速回归：数据集 + 质量 + 静态检查 + 接口 + 指标
node testdata/acceptance-10/run-acceptance.mjs --phases=fast

# 全量：追加运维单测与真实库集成（耗时较长）
node testdata/acceptance-10/run-acceptance.mjs

# 只导入并校验数据集
node testdata/acceptance-10/run-acceptance.mjs --phases=dataset

# 指定测试库
node testdata/acceptance-10/run-acceptance.mjs --dg-db=itop_dg_test --ops-db=itop_ops_test
```

产物：

- `report/acceptance-<时间戳>.json`：完整结构与原始结果
- `report/acceptance-<时间戳>.md`：10.1/10.2/10.5/10.6 汇总
- `report/acceptance-latest.*`：最新一次结果
- `report/logs/*.log`：tsc/biome/vitest 原始输出

## 阶段说明

`all` 的默认执行顺序为 `static → unit → db → dataset → quality → api → metrics`：先跑回归，再导入数据集，避免真实库用例的清理逻辑影响数据集计数。也可用 `--phases=` 任意组合。

| 阶段 | 对应章节 | 内容 |
|---|---|---|
| dataset | §10.5 | 迁移 + 导入数据集 + 重复导入幂等 + 计数/脏数据/投影一致性校验 |
| quality | §10.2 TC-06~09 | 执行质量任务，验证每类脏数据被对应规则命中 |
| static | §10.1/§10.3 | `npm run tsc`、`npm run biome:lint` |
| api | §10.2/§10.4 | 15 条接口冒烟（200/403/404）+ IC-04 dry-run 全链路 |
| metrics | §10.6 | L-01~L-07、M-09、M-12 取数；缺样本返回 null |
| unit | §10.1 | `npm run test:ops`（I0–I4 与运维基础单测） |
| db | §10.1 | `test:db` + `test:ops:db` + `test:i0~i4:db` 真实库集成 |

## 边界与口径

1. **不伪造通过**：M-02/03/04/05/06/07/08/10/11 需要生产基线、组织人数、iTop 工单或连续运行数据，测试库无法提供时报告为 `null` 并说明原因。
2. **dry-run 不计入成功率**：IC-04 场景显式断言 `dryRun=true`，执行可靠性指标不把 dry-run 当真实执行。
3. **iTop 依赖**：`fixtures/workorders.json` 提供三类工单载荷；iTop 不可达时 WC-01~07 标记 `blocked`，不做本地伪建单。
4. **手工项**：3D 变色、浏览期交互、离线 compose 属 §10.4 手工步骤，coverage.json 中标记 `manual/blocked`。
5. **安全**：执行器拒绝非 `_test` 库；如需临时放行须显式 `--allow-non-test`，不作为验收依据。
6. **可重复**：每次 `dataset` 阶段会先清理 ACC10 数据再导入；`db` 阶段开始前也会清理，避免真实库用例的全量计数断言受验收数据影响，结束后自动重新导入。
7. **外部依赖**：iTop、离线 Docker、3D 实时资产不在本仓库内，相关用例保持 `blocked`，需在对应环境按 `fixtures/workorders.json` 与 §10.4 脚本补测。
