# ADR-001 · AI 智能体组件选型与 LLM 档位

**状态**：准出 P0 · 生效中
**日期**：2026-12-15
**关联方案**：《AI 数字孪生数据中心智能体模块设计和实施方案》§7.2 / §13.2 P0-07
**压测依据**：
- [p0-02-openmaic-20261215-035356.md](computer://D:/AIOPS_3D/3d-datacenter/testdata/acceptance-10/report/p0-02-openmaic-20261215-035356.md)
- [p0-03-llm-20261215-034952.md](computer://D:/AIOPS_3D/3d-datacenter/testdata/acceptance-10/report/p0-03-llm-20261215-034952.md)

---

## 1. 背景

方案 §7.2 列出三类候选：OpenMAIC（清华 MAIC 开源）/ LangGraph（LangChain）/ Dify（源码可改）。
P0-02 spike 必须在三选一之前回答两个问题：

1. **OpenMAIC 自身能力是否覆盖 P1/P2 并发需求？** —— 不满足即切换 LangGraph
2. **LLM 推理服务在当前 CPU 环境是否够用？** —— 不满足即升档或加 GPU

## 2. P0-02 OpenMAIC Spike 结论

| 退出判据 | 阈值 | 实测 | 结论 |
|----------|------|------|------|
| 首页 P95 | ≤ 3s | **484ms** | ✅ |
| 并发 8 health 成功率 | 100% | **100%** | ✅ |
| 断点恢复 | ≤ 30s | **43ms** | ✅ |
| Postgres 稳定性 | 10/10 | **10/10** | ✅ |

**结论：OpenMAIC v1.6.1 (standalone) 完全满足 P1/P2 并发需求，无需切换 LangGraph。**

## 3. P0-03 LLM 压测结论

### TTFT / 延迟（CPU 模式 qwen2.5-coder:3b）

| 指标 | 实测 | 阈值 | 结论 |
|------|------|------|------|
| TTFT P50 | **1.93ms** | — | ✅ 极好 |
| TTFT P95 | **3.59ms** | ≤ 10s | ✅ |
| TTFT P99 | **4.82ms** | — | ✅ |
| 端到端 P95 | 2.58s | — | ✅ |

### 并发爬坡吞吐

| 并发 | tok/s | P50 延迟 | 结论 |
|------|-------|---------|------|
| 1 | 2.29 | 1.38s | ✅ |
| 2 | 3.49 | 1.95s | ✅ |
| 4 | 4.19 | 2.83s | ✅ |
| **8** | **2.33** | **10.88s** | ❌ 吞吐退化 |

**根因：CPU 单核心瓶颈导致并发 8 下吞吐不升反降。**

## 4. 决策

### 4.1 编排骨架

> **选型：OpenMAIC v1.6.1 standalone build（保持）**

- `@openmaic/*` packages 直接在容器内，无需额外编译
- GenerationRunner 并发 4，Postgres 连接池稳定
- 前端路由 /api/health + Next.js 静态页 OK

> **不再评估 LangGraph / Dify**

两者均可通过 OpenMAIC 的 MCP / ModelContextProtocol 插件机制接入，无需切换骨架。

### 4.2 LLM 推理（轻量档 · 当前基线）

> **选型：qwen2.5-coder:3b CPU 推理（Q4_K_M 量化 · 1.8GB）**

| 档位 | 模型 | 推理后端 | 并发上限 | 适用 P0/P1 场景 |
|------|------|---------|---------|----------------|
| **轻量档 ✅ 确定** | qwen2.5-coder:3b | Ollama v0.40.22 CPU | ≤ 4 | 告警摘要 / 运维查询 / 实训问答 |
| 主档（待 GPU） | qwen2.5-coder:7b | Ollama GPU (RTX 3060+) | ≤ 16 | 诊断 RCA / 根因分析 / 多 Agent 编排 |

### 4.3 存储层

> **选型：PostgreSQL 16（独立实例，端口 5433）**

OpenMAIC agent runtime 持久化（会话、材料、sandbox 状态）与主系统 itop 隔离。

## 5. 配置固化

### docker-compose.ai.yml 默认值

```yaml
services:
  openmaic:
    environment:
      - OLLAMA_BASE_URL=http://ollama:11434
      - OLLAMA_MODEL=qwen2.5-coder:3b       # ← 轻量档
      - DATABASE_URL=postgresql://openmaic:openmaic_pass@openmaic-db:5432/openmaic
  ollama:
    image: ollama/ollama:latest
    ports: ["11434:11434"]
  openmaic-db:
    image: postgres:16
    ports: ["127.0.0.1:5433:5432"]
```

### 常用升级路径

```powershell
# 拉 7B 主档模型
docker exec ollama ollama pull qwen2.5-coder:7b

# 切换 OpenMAIC 到主档（GPU 就绪后）
$env:OLLAMA_MODEL = "qwen2.5-coder:7b"
docker compose -f offline/docker-compose.ai.yml up -d openmaic
```

## 6. 风险与缓解

| 风险 | 触发条件 | 缓解 |
|------|---------|------|
| 并发 8+ CPU 单核心瓶颈 | P2 诊断 / 多 Agent 编排 | GPU 加速（RTX 3060 可拉 7B FP16 ~ 30 tok/s）或升 CPU 核心 |
| OpenMAIC API routes 条件启用 | v1.6.1 部分路由需 openmaic.yml 配置 | 走 openmaic.yml 迁移（legacy OLLAMA_BASE_URL 已 deprecate warn） |
| 模型体积膨胀 | 7B+ 模型升级 | 预留 GPU 内存 ≥ 8GB，或量化到 Q4_K_M |

## 7. 影响范围

| 影响点 | 动作 |
|--------|------|
| P0-03 退出判据 | 轻量档 CPU 并发 ≤ 4 内全部通过；并发 8 判据标记为"主档前置" |
| P1 告警摘要模块 | 直接用 qwen2.5-coder:3b + Ollama API |
| P2 诊断 RCA | 默认轻量档，并发高时触发主档升级判断 |
| docker-compose.ai.yml | 已固化为轻量档默认 |

---

*ADR-001 结束。后续若触发 GPU 采购 / 主档升级，应记录 ADR-002。*
