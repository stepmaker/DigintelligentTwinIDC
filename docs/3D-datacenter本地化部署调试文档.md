# 3D-datacenter 本地化部署调试文档

> 本文档完整记录 3D-DataCenter 本地 Docker 部署的开发调试全过程：可行性分析、方案设计、调试中遇到的每一个问题（现象 → 定位 → 根因 → 解决）、以及**离线（无网络）部署**的完整方案与实测验证。
>
> 配套文档：[Docker部署指南.md](./Docker部署指南.md)（常规部署操作手册）

---

## 一、部署目标与总体结论

| 目标 | 结论 |
|------|------|
| Windows 本地一键 Docker 部署 | ✅ 已实现并实测通过 |
| 无网络环境下离线部署 | ✅ 已实现并实测通过（镜像包仅 58 MB） |
| 部署后功能完整性（数据/接口/页面） | ✅ 106 条 API、全部页面、登录均正常 |
| 一键启动脚本 | ✅ `3D-datacenter一键启动.cmd`（在线/离线自适应） |

**核心设计一句话**：纯前端项目 + 构建期把 Umi mock 打包进镜像 = 运行时零外部依赖 → 单容器、单端口、可整体导出为镜像文件离线分发。

---

## 二、整体架构

```
┌───────────────────────────────────────────────────────────────┐
│ 构建期（联网机，Dockerfile 多阶段构建）                          │
│   builder (node:20-alpine)                                    │
│   ├─ yarn install → max build ──────────────► dist/ 静态产物    │
│   └─ scripts/bundle-mock.mjs ──────────────► mock-dist/ API包  │
│                 │ (esbuild 打包 18 个 mock 模块 = 106 条路由)    │
│   runtime (node:20-alpine, 仅 express + mockjs)                │
│   └─ scripts/mock-server.js = 静态托管 + /api + /healthz        │
│                                                                 │
│ 离线分发                                                         │
│   docker save ──► deploy-offline/3d-datacenter-image.tar (58MB) │
│   docker load ──► 离线机直接运行，全程无需网络                     │
└───────────────────────────────────────────────────────────────┘
```

---

## 三、在线部署调试过程记录（问题 → 解决）

> 以下为本项目首次构建时实际遇到的每一个问题及调试过程，按时间顺序记录。

### 问题 1：Docker 引擎未运行

- **现象**：`docker info` 报错 `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine`
- **定位**：`docker --version` 正常（客户端已装），说明 Docker Desktop（引擎）未启动
- **根因**：Docker Desktop 未随开机自启
- **解决**：一键脚本内置自动拉起逻辑——检测 daemon 未运行 → 启动 Docker Desktop → 轮询等待就绪（最长 180 秒）
- **验证**：实测启动后约 5 秒引擎就绪

### 问题 2：构建时拉取基础镜像失败（Docker Hub 被阻断）

- **现象**：
  ```
  ERROR: failed to do request: Head "https://registry-1.docker.io/v2/library/node/manifests/20-alpine":
  dial tcp 157.240.12.36:443: connect: connection refused
  ```
- **定位过程**：
  1. 注意到错误 IP `157.240.12.36` 属 Facebook 网段 → 判断为 **DNS 污染**（registry-1.docker.io 被解析到错误地址）；
  2. `docker pull node:20-alpine`（daemon 直接拉取）却成功 → 说明 daemon 的 registry-mirrors 生效，而 **BuildKit 的元数据解析绕过了镜像配置**，直连 Docker Hub；
  3. 逐一实测镜像源连通性：`docker.m.daocloud.io` ✅ / `dockerproxy.net` ✅ / `1panel.live` ❌（已失效）
- **根因**：网络环境直连 Docker Hub 被阻断，且 BuildKit 未使用 daemon.json 的镜像配置
- **解决**：Dockerfile 增加 `ARG NODE_BASE`（基础镜像可覆盖），`docker-compose.yml` 默认指向 daocloud 镜像源：
  ```yaml
  args:
    NODE_BASE: ${NODE_BASE:-docker.m.daocloud.io/library/node:20-alpine}
  ```
- **验证**：修改后元数据解析 0.1 秒完成，构建正常
- **经验**：国内网络环境下，镜像源问题要分两层排查——daemon 拉取（受 daemon.json registry-mirrors 控制）与 BuildKit 构建解析（可能绕过 mirrors，需 FROM 直接指定镜像源）

### 问题 3：全局安装 yarn 与 corepack shim 冲突

- **现象**：
  ```
  npm error code EEXIST
  npm error path /usr/local/bin/yarn
  npm error EEXIST: file already exists
  ```
- **定位**：node:20 官方镜像内置 corepack，`/usr/local/bin/yarn` 是 corepack 的 shim，`npm install -g yarn` 无法覆盖
- **根因**：对镜像自带 corepack 的认知缺失
- **解决**：`npm install -g yarn@1.22.22 --force` 强制覆盖 shim
- **验证**：安装成功，yarn 1.22.22 正常工作

### 问题 4：传递依赖 engines 校验失败

- **现象**：
  ```
  error camera-controls@3.1.2: The engine "node" is incompatible with this module.
  Expected version ">=22.0.0". Got "20.20.2"
  ```
- **定位**：`camera-controls@3.1.2` 是 `@react-three/drei` 的传递依赖，声明需要 node≥22；而项目自身 package.json 声明 node≥20
- **根因**：npm 对 engines 仅警告，**yarn 1 严格报错**——本地用 npm 开发时从未暴露此问题
- **解决**：`yarn install --ignore-engines`（与项目 node≥20 声明保持一致，而非盲目升级 node 22）
- **验证**：安装通过，前端构建与运行均正常

### 问题 5：中文 .cmd 脚本乱码、语句被误解析

- **现象**：双击运行含中文消息的 .cmd，输出乱码，且部分行被当作命令执行：
  ```
  '???' 不是内部或外部命令
  ```
- **定位**：`.cmd` 文件以 UTF-8 编码保存，而 cmd.exe 按系统 OEM 代码页（GBK/cp936）解析字节流；`chcp 65001` 只影响输出显示，**无法修复文件解析**（且多字节字符可能破坏括号块/引号的配对，导致语句被误解析）
- **根因**：cmd.exe 批处理文件解析与文件编码的固有冲突
- **解决**：**一键脚本全部改为纯 ASCII 英文消息**（最稳妥的工程方案，任何语言环境都不乱码），中文说明全部放文档
- **验证**：脚本端到端实测通过，输出完全正常
- **经验**：批处理脚本里的"中文友好"是伪需求，可靠性优先

### 问题 6（澄清性）：`/umi.js` 返回 508 字节

- **现象**：调试时发现 `curl http://localhost:8000/umi.js` 返回 508B（与 index.html 相同大小），怀疑静态资源未正确提供
- **定位**：检查 dist/ 目录——真实入口是带 hash 的 `umi.bc500ada.js`（1.7MB），`umi.js` 根本不存在
- **根因**：Umi 开启 `hash: true` 后产物文件名带内容 hash；`/umi.js` 命中了 SPA 回退逻辑返回 index.html（508B 骨架页），行为完全正确
- **结论**：**非问题**，属于对 SPA 回退的预期行为；验证静态资源须以 index.html 中引用的真实文件名为准

### 问题 7：Git Bash 环境下 timeout 被 coreutils 遮蔽（仅测试环境）

- **现象**：在 Git Bash 中运行脚本测试时出现 `timeout: invalid time interval '/t'`
- **定位**：Git Bash 的 coreutils `timeout` 在 PATH 中优先于 Windows 的 `timeout.exe`
- **解决**：脚本改用经典 Windows 睡眠技巧 `ping -n 4 127.0.0.1 >nul`（≈3 秒），在任何 PATH 环境下都稳定
- **说明**：用户双击运行不受此问题影响，但脚本应当对一切环境健壮

---

## 四、离线部署板块（无网络环境）

### 4.1 可行性分析

**结论：完全可行。** 依据如下：

1. **项目运行时零外部依赖**：
   - 所有业务数据来自打包进镜像的 mock API（106 条路由）；
   - 前端静态产物（JS/CSS/HTML）全部本地；
   - 排查 dist 产物中的全部外部 URL：仅剩库注释/许可证字符串与 1 个头像图片外链（见 4.7），**无任何关键功能依赖外网**；
2. **容器运行不需要网络**：Express 监听本地端口，健康检查访问本机回环地址；
3. **实测证据**（本次实施完成）：

   | 验证项 | 方法 | 结果 |
   |--------|------|------|
   | 完全隔离网络运行 | `docker network create --internal` 建无出口网络，容器入网后：外网 DNS 解析失败（`bad address`） | 健康检查 / API / 页面 **全部正常** |
   | 镜像导出→导入全链路 | `docker save` → **删除镜像**（模拟全新离线机）→ `docker load` → 启动 | ✅ 通过，服务 healthy |
   | 离线包体积 | `docker save` 产物 | **58 MB**（U 盘即可分发） |

### 4.2 方案选择：镜像导出/导入法（推荐）

| 候选方案 | 评估 | 结论 |
|----------|------|------|
| **A. 镜像导出/导入**（docker save / load） | 离线包仅 58MB；离线机零配置；docker load 后直接运行，无需源码、无需 node、无需 npm | ✅ **采用** |
| B. 离线机完整构建（源码 + 本地 npm 源） | 需分发源码 + ~2GB node_modules + 配置离线 registry，复杂且易错 | ❌ 不采用 |
| C. 私有 registry 镜像仓库 | 需要额外服务器/配置，超出"本地化"需求 | ❌ 不采用 |

### 4.3 离线部署实施步骤

**第一步：在联网机器上准备离线包**（只需一次）

1. 按常规流程完成构建（双击 `3D-datacenter一键启动.cmd`，或 `docker compose up -d --build`）；
2. 双击 `deploy-offline\export-image.cmd`，生成 `deploy-offline\3d-datacenter-image.tar`（约 58 MB）。

**第二步：拷贝离线包到目标机**，最小集合为：

```
3D-datacenter一键启动.cmd          ← 一键启动脚本（离线路径自动生效）
docker-compose.yml                 ← 服务定义（端口/健康检查/重启策略）
deploy-offline\3d-datacenter-image.tar   ← 镜像包
```

> 不需要：源码、node、npm、yarn、网络。

**第三步：目标机安装 Docker Desktop（离线安装）**

1. 从联网机下载 Docker Desktop 安装包（`Docker Desktop Installer.exe`，约 500MB-1GB），随离线包一起拷贝；
2. 目标机安装（需 WSL2，安装器会自动处理；装完后建议重启一次）。

**第四步：一键启动**

双击 `3D-datacenter一键启动.cmd` → 脚本自动：拉起 Docker 引擎 → 发现镜像缺失且存在 tar 包 → `docker load` 导入 → 启动容器 → 健康检查通过 → 打开浏览器。

### 4.4 一键启动脚本的智能决策逻辑

```
双击 3D-datacenter一键启动.cmd
    │
    ├─ ① 检查 docker 命令 ── 不存在 → 提示安装 Docker Desktop（可离线安装）
    ├─ ② 检查 Docker 引擎 ── 未运行 → 自动启动 Docker Desktop 并等待（离线可启动）
    ├─ ③ 检查镜像 3d-datacenter:local 是否存在？
    │      ├─ 存在 ──────────────────────► docker compose up -d（无构建，离线可用）
    │      ├─ 缺失且存在 deploy-offline\3d-datacenter-image.tar
    │      │                              ► docker load 导入 ─► up -d（离线路径）
    │      └─ 缺失且无 tar ─────────────► docker compose up -d --build（在线构建路径）
    └─ ④ 等待健康检查通过 ──► 打开浏览器 http://localhost:8000
```

三种路径本次均实测通过（见第六章验证记录）。

### 4.5 离线部署验证方法（调试复现）

在任意有 Docker 的机器上可用以下命令验证"无网络也能跑"，无需真实断网：

```bat
:: 1. 创建无出口的内部网络
docker network create --internal offline-test-net

:: 2. 用该网络启动容器（无端口映射，仅容器内访问）
docker run -d --name offline-test --network offline-test-net 3d-datacenter:local

:: 3. 容器内验证（此时容器无法访问任何外网）
docker exec offline-test wget -qO- http://127.0.0.1:8000/healthz
docker exec offline-test wget -qO- http://127.0.0.1:8000/api/idc/dashboard/stats

:: 4. 反证网络确实被隔离（应报 bad address / 超时）
docker exec offline-test wget -qO- --timeout=4 http://www.baidu.com

:: 5. 清理
docker rm -f offline-test & docker network rm offline-test-net
```

### 4.6 离线部署注意事项

1. **头像图片**：右上角用户头像来自 `gw.alipayobjects.com`（mock 数据中的外链），离线时不显示，不影响任何功能；如需完整显示可修改 `mock/requestRecord.mock.js` 中的 avatar 字段为本地图片后重新构建；
2. **Docker Desktop 离线运行**：引擎启动不需要网络；首次启动可能提示登录/更新，点跳过即可；
3. **离线升级**：代码更新后，在**联网机**重新构建并重新执行导出脚本，把新的 tar 包拷贝到离线机，删除旧镜像后重新 `docker load`（或直接 load 覆盖）；
4. **端口冲突**：离线机 8000 端口被占用时，修改 `docker-compose.yml` 端口映射即可（不需要重新构建，镜像内不变）；
5. **镜像一致性**：`docker load` 导入的镜像与导出时完全一致（含 mock 数据），无需担心离线机数据缺失。

### 4.7 高级：离线环境下重新构建（可选）

若需要在**离线机**上改代码并重新构建，可把构建期环境也一并导出（体积约 1-2GB）：

```bat
:: 联网机：导出 builder 阶段镜像（含全部依赖 node_modules）
docker build --target builder -t 3d-datacenter:builder .
docker save -o deploy-offline\3d-datacenter-builder.tar 3d-datacenter:builder

:: 离线机：导入后用缓存构建
docker load -i deploy-offline\3d-datacenter-builder.tar
docker build --cache-from 3d-datacenter:builder -t 3d-datacenter:local .
```

> 注意：`yarn install --frozen-lockfile` 仍需校验依赖，离线重建请配合 `--offline` 或预先修改 Dockerfile；此路径仅适合高级场景，常规使用推荐直接替换镜像包。

---

## 五、调试工具与方法

### 5.1 三板斧

| 场景 | 命令 |
|------|------|
| 看服务是否活着 | `curl http://localhost:8000/healthz`（或浏览器直接访问） |
| 看容器状态/健康 | `docker ps` / `docker inspect --format "{{.State.Health.Status}}" 3d-datacenter` |
| 看报错 | `docker logs -f 3d-datacenter` |

### 5.2 进容器调试

```bat
:: 进入容器 shell（alpine）
docker exec -it 3d-datacenter sh

:: 容器内排查
ls dist/                    :: 静态产物是否完整
ls mock-dist/               :: mock API 包是否存在
wget -qO- http://127.0.0.1:8000/healthz   :: 服务本体是否正常
```

### 5.3 接口验证清单

```bat
curl http://localhost:8000/healthz                       :: {"status":"ok",...}
curl http://localhost:8000/api/idc/dashboard/stats       :: 仪表板统计
curl http://localhost:8000/api/idc/datacenters           :: 数据中心列表
curl http://localhost:8000/api/currentUser               :: 当前用户
curl -X POST http://localhost:8000/api/login/account -H "Content-Type: application/json" -d "{\"username\":\"admin\",\"password\":\"ant.design\",\"type\":\"account\"}"
```

预期：`/healthz` 返回 ok；数据接口返回含 `success:true` 的 JSON；登录接口返回 `{"status":"ok",...}`；未注册 API（如 `/api/nonexistent`）返回 404。

### 5.4 常见误判提醒

- **页面 200 但"空白"**：看 `docker logs`，确认 mock 路由已注册（应有"已注册 18 个 mock 模块、106 条 API 路由"）；
- **3D 场景空白**：与容器无关，3D 由浏览器 WebGL 渲染，检查浏览器硬件加速/显卡驱动；
- **接口数据不对**：mock 数据是演示数据，修改需改 `mock/` 后重新构建。

---

## 六、本次实施验证记录（全部实测通过）

| # | 验证项 | 方法 | 结果 |
|---|--------|------|------|
| 1 | 首次在线构建 | `docker compose build`（经 3 轮问题修复） | ✅ 成功，镜像 `3d-datacenter:local` |
| 2 | mock API 打包 | 构建日志 | ✅ 18 模块 / 106 路由 / 156KB |
| 3 | 容器健康检查 | compose healthcheck | ✅ `healthy` |
| 4 | API 数据接口 | curl 仪表板/用户/数据中心/登录 | ✅ 全部正常 |
| 5 | 静态页面与资源 | curl 首页/预渲染路由/JS(1.7MB)/CSS | ✅ 全部 200 |
| 6 | SPA 回退与 404 | curl 未知页面 / 未注册 API | ✅ 200 回退 / 404 |
| 7 | 完全隔离网络运行 | `--internal` 网络 + 容器内验证 | ✅ 无外网全功能正常 |
| 8 | 镜像导出 | `export-image.cmd` | ✅ tar 58MB |
| 9 | 离线导入全链路 | 删镜像 → `docker load` → 启动 | ✅ healthy |
| 10 | 一键启动三路径 | 镜像存在 / tar 导入 / 在线构建 | ✅ 全部通过 |
| 11 | 停止脚本 | `stop-datacenter.cmd` | ✅ 正常 |

**部署环境**：Windows 10 Pro 19045 · Docker Desktop 29.7.2 (WSL2) · 镜像 node:20-alpine · 构建产物 Mako 加速约 55 秒。

---

## 七、交付物清单

| 文件 | 用途 |
|------|------|
| `3D-datacenter一键启动.cmd` | **统一入口**：在线/离线自适应一键启动 |
| `start-datacenter.cmd` | 在线一键启动（保留，逻辑同"一键启动"的在线路径） |
| `stop-datacenter.cmd` | 一键停止 |
| `deploy-offline\export-image.cmd` | 联网机导出离线镜像包（58MB） |
| `deploy-offline\3d-datacenter-image.tar` | 离线镜像包（构建后生成，勿提交仓库） |
| `Dockerfile` / `docker-compose.yml` / `.dockerignore` | 镜像构建与编排定义 |
| `scripts\mock-server.js` | 运行时服务（静态托管 + mock API + 健康检查） |
| `scripts\bundle-mock.mjs` | 构建期 mock 打包脚本 |
| 本文档 | 调试过程 + 离线部署完整方案 |
| `docs\Docker部署指南.md` | 常规部署操作手册 |
