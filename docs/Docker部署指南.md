# 3D-DataCenter 本地 Docker 部署实施文档

> 适用环境：Windows 10 / 11（Docker Desktop，WSL2 后端）
> 部署方式：单容器（Express 托管前端静态产物 + `/api` mock 数据接口）

---

## 一、方案概述

### 1.1 项目特点与 Docker 化要点

3D-DataCenter 是一个**纯前端**项目（React 19 + UmiJS 4 + Ant Design Pro 6 + Three.js）：

- 无后端、无数据库，所有业务数据由 `mock/` 目录下的 Umi mock 文件提供；
- Umi 的 mock **仅开发模式生效**，生产构建（`max build`）产物 `dist/` 是纯静态文件，不包含 mock；
- 若直接用 nginx 等静态服务器托管 `dist/`，页面能打开，但所有 `/api/**` 请求会 404，**数据全部为空**。

因此本方案的关键设计是：**将现有 mock 文件打包为独立 API 模块，与静态资源一起放入容器**，实现"单容器、单端口、开箱即用"。

### 1.2 架构图

```
┌─────────────────────────────────────────────────────────────┐
│                     宿主机（Windows）                          │
│                                                             │
│   start-datacenter.cmd ──► Docker Desktop (daemon)          │
│                                                             │
│   ┌───────────────────────────────────────────────────────┐ │
│   │  容器 3d-datacenter  (node:20-alpine, 端口 8000)        │ │
│   │                                                       │ │
│   │   scripts/mock-server.js (Express)                    │ │
│   │   ├── /healthz             健康检查                    │ │
│   │   ├── /api/**              mock 数据接口               │ │
│   │   │        ▲ 来自 mock-dist/mock-bundle.cjs            │ │
│   │   │        ▲ （构建期由 esbuild 打包 mock/*.ts 生成）    │ │
│   │   └── /*                    静态资源 + SPA 回退        │ │
│   │        ▲ 来自 dist/（构建期由 yarn build 生成）          │ │
│   └───────────────────────────────────────────────────────┘ │
│                        ▲  http://localhost:8000              │
│                                                             │
│        浏览器（WebGL 渲染在浏览器本地执行，与容器无关）          │
└─────────────────────────────────────────────────────────────┘
```

### 1.3 镜像构建流程（多阶段）

| 阶段 | 基础镜像 | 工作 |
|------|---------|------|
| builder | node:20-alpine | `yarn install` → `yarn build`（产出 dist/）→ `node scripts/bundle-mock.mjs`（产出 mock-dist/） |
| 运行时 | node:20-alpine | 仅安装 `express` + `mockjs`，拷贝 dist/ 与 mock-dist/，启动 mock-server.js |

最终镜像体积约 200 MB（不含构建依赖），启动秒级。

---

## 二、前提条件

### 2.1 硬件/软件要求

| 项目 | 要求 |
|------|------|
| 操作系统 | Windows 10（1903+）/ Windows 11 |
| Docker Desktop | 4.x+（含 Docker Compose v2） |
| 内存 | ≥ 8 GB（构建期 Node 需要约 4 GB） |
| 磁盘 | ≥ 10 GB 可用空间 |
| 浏览器 | Chrome / Edge 最新版（需支持 WebGL，3D 渲染在浏览器本地执行） |

### 2.2 安装 Docker Desktop

1. 下载安装包：<https://www.docker.com/products/docker-desktop/>
2. 安装时勾选 **Use WSL 2 instead of Hyper-V**（默认已勾选）；
3. 安装完成后重启系统，启动 Docker Desktop，等待左下角引擎状态变为绿色
   （`Settings → General → Start Docker Desktop when you sign in` 建议勾选，方便一键脚本自动拉起引擎）；
4. 验证：

```bat
docker --version
docker compose version
docker info
```

`docker info` 能正常输出即表示引擎就绪。

> **中国大陆网络加速（强烈建议）**
>
> 1. npm 加速：构建时使用 npmmirror 源（见 6.1 节）；
> 2. Docker Hub 加速：Docker Desktop → Settings → Docker Engine，在 `registry-mirrors` 中添加镜像地址，如：
>
> ```json
> {
>   "registry-mirrors": [
>     "https://docker.1ms.run",
>     "https://docker.xuanyuan.me"
>   ]
> }
> ```
>
> 保存后点击 Apply & Restart。

---

## 三、一键部署（推荐）

1. 将本项目完整拷贝到目标机器（含 `mock/`、`scripts/`、`config/`、`src/` 等源码目录，构建在容器内进行）；
2. **双击 `3D-datacenter一键启动.cmd`**（推荐：在线/离线自适应；`start-datacenter.cmd` 为纯在线版本），脚本自动完成：

   | 步骤 | 行为 |
   |------|------|
   | 1. 环境检查 | 检测 docker 命令是否存在 |
   | 2. 引擎拉起 | 若 daemon 未运行，自动启动 Docker Desktop 并轮询等待（最长 180 秒） |
   | 3. 构建启动 | 执行 `docker compose up -d --build`（首次构建约 5–15 分钟，之后秒级） |
   | 4. 健康检查 | 轮询容器健康状态（最长 120 秒） |
   | 5. 打开浏览器 | 自动打开 `http://localhost:8000` |

3. 使用账号登录：**admin / ant.design**（或 user / ant.design）。

停止服务：双击 `stop-datacenter.cmd`。

> 🚫📶 **离线部署（无网络环境）**：本项目已支持完全离线部署——联网机导出 58MB 镜像包，离线机导入后一键启动，全程无需网络。完整方案、可行性分析与实测验证见 [3D-datacenter本地化部署调试文档.md](./3D-datacenter本地化部署调试文档.md) 第四章。

---

## 四、手动部署（等价命令）

```bat
cd /d D:\develop\3d-datacenter

:: 1. 构建镜像并后台启动
docker compose up -d --build

:: 2. 查看状态与日志
docker compose ps
docker logs -f 3d-datacenter

:: 3. 停止 / 启动 / 重启
docker compose down
docker compose up -d
docker compose restart
```

仅重建（代码变更后）：

```bat
docker compose build
docker compose up -d
```

---

## 五、验证清单

### 5.1 接口验证

```bat
:: 健康检查
curl http://localhost:8000/healthz
:: 预期: {"status":"ok","service":"3d-datacenter",...}

:: 仪表板统计数据
curl http://localhost:8000/api/idc/dashboard/stats
:: 预期: 返回 datacenterCount/cabinetCount 等字段

:: 当前用户
curl http://localhost:8000/api/currentUser
:: 预期: 返回用户 JSON

:: 数据中心列表
curl http://localhost:8000/api/idc/datacenters
```

### 5.2 页面验证

| 页面 | 检查项 |
|------|--------|
| 登录页 | 输入 admin / ant.design 可正常登录 |
| 仪表板 | 统计卡片、趋势图、机柜使用率排行有数据 |
| 数据中心管理 | 数据中心/机柜/设备/端口/连接 增删改查正常 |
| 数据中心 3D 视图 | 3D 场景渲染、旋转/缩放、点击设备弹出信息 |
| 机柜 3D 视图 | 机柜模型、U 位标尺、设备状态颜色 |
| 环境监控 | 温湿度趋势、能耗统计、PUE 曲线 |
| 3D 热力图 | 机柜温度热力图叠加显示 |
| 告警中心 | 告警列表、确认/解决操作 |
| 网络拓扑 | G6 拓扑图渲染、连线关系 |

> 3D 渲染由浏览器 WebGL 完成，与容器无关。若 3D 空白，请检查浏览器硬件加速是否开启、显卡驱动是否正常。

---

## 六、配置与优化

### 6.1 npm 源加速（中国大陆）

方式一：临时环境变量（推荐）

```bat
set NPM_REGISTRY=https://registry.npmmirror.com
docker compose build --build-arg NPM_REGISTRY=%NPM_REGISTRY%
```

方式二：直接改 `docker-compose.yml` 中的 `NPM_REGISTRY` 默认值。

### 6.2 基础镜像源（NODE_BASE）

`docker-compose.yml` 中基础镜像默认使用 **daocloud 镜像源**（`docker.m.daocloud.io/library/node:20-alpine`），以适配无法直连 Docker Hub 的网络环境（本机实测 Docker Hub 的 `registry-1.docker.io` 解析被污染、连接被拒）。

网络可达 Docker Hub 的环境可改回官方源：

```yaml
args:
  NODE_BASE: ${NODE_BASE:-docker.io/library/node:20-alpine}
```

或临时覆盖：`set NODE_BASE=docker.io/library/node:20-alpine` 后执行 `docker compose build`。

### 6.3 更换访问端口

修改 `docker-compose.yml`：

```yaml
ports:
  - "9000:8000"   # 宿主 9000 → 容器 8000
```

重新执行 `docker compose up -d`（无需重新构建）。同时把 `start-datacenter.cmd` 中的访问地址改为新端口。

### 6.4 局域网访问

容器内监听 `0.0.0.0:8000`，其他机器可直接访问 `http://<本机IP>:8000`。
如无法访问，请在 Windows 防火墙中放行 Docker Desktop / 对应端口。

### 6.5 构建内存不足

若构建时报 `JavaScript heap out of memory` 或进程被杀死：

1. Docker Desktop → Settings → Resources → Memory 调至 8 GB；
2. 或调整 `Dockerfile` 中 `NODE_OPTIONS=--max-old-space-size` 的值。

---

## 七、日常运维

| 操作 | 命令 |
|------|------|
| 查看实时日志 | `docker logs -f 3d-datacenter` |
| 查看容器状态 | `docker compose ps` |
| 重启服务 | `docker compose restart` |
| 停止服务 | `docker compose down`（镜像保留） |
| 更新代码后重新部署 | `docker compose build && docker compose up -d` |
| 完全卸载（含镜像） | `docker compose down && docker rmi 3d-datacenter:local` |

### 7.1 治理模块（itop_dg）

治理模块与主应用同一容器，数据库使用同一 MySQL 实例的独立 schema `itop_dg`，不写 iTop 业务库。

| 操作 | 命令 / 说明 |
|------|-------------|
| 健康检查 | `curl http://localhost:8000/api/governance/v1/health` |
| 迁移执行 | 容器启动时自动执行 `server/governance/sql/*.sql`，版本记录在 `dg_schema_version`，重复启动幂等 |
| 跳过迁移 | 设置环境变量 `DG_SKIP_MIGRATION=1`（治理接口返回 `DG-5001`，不影响存量功能） |
| 查看已应用版本 | `docker exec itop-db mysql -uroot -p<密码> -e "SELECT * FROM itop_dg.dg_schema_version"` |
| 备份治理库 | `docker exec itop-db mysqldump -uroot -p<密码> --single-transaction itop_dg > itop_dg_backup.sql` |
| 恢复治理库 | `docker exec -i itop-db mysql -uroot -p<密码> itop_dg < itop_dg_backup.sql` |

治理权限：请求头 `X-DG-User` / `X-DG-Role`（过渡方案），权限点与角色授权存 `dg_sys_role`、`dg_sys_role_perm`，用户机房范围存 `dg_user_scope`。非 admin 角色只能看到授权机房数据。

### 7.2 升级与回滚演练

升级（前向兼容）：

```bash
docker compose down                 # 保留卷与镜像
docker load -i offline/images/3d-datacenter.tar   # 载入新版本镜像
docker compose up -d
docker logs -f 3d-datacenter        # 确认迁移日志与健康检查
```

回滚（schema 只增不删，旧镜像可直接读数）：

```bash
docker compose down
docker load -i <上一版本>/3d-datacenter.tar
docker compose up -d
```

回滚前建议先执行 7.1 的治理库备份；迁移脚本不做破坏性 DDL，因此回滚镜像不需要回滚 schema。若需完全回退数据，使用备份 SQL 恢复。

---

## 八、故障排查

| 现象 | 原因 | 解决 |
|------|------|------|
| 提示 docker 命令不存在 | 未安装 Docker Desktop | 安装 Docker Desktop（见 2.2） |
| 等待 Docker 引擎超时 | Docker Desktop 启动失败（WSL2 异常） | 手动打开 Docker Desktop；或管理员执行 `wsl --update` 后重启 |
| 构建时 `yarn install` 卡住/超时 | npm 源网络不通 | 使用 npmmirror 加速（见 6.1） |
| 拉取 node:20-alpine 很慢 | Docker Hub 网络问题 | 配置 registry-mirrors（见 2.2） |
| 构建报 `registry-1.docker.io ... connection refused` | 直连 Docker Hub 被阻断（DNS 污染） | 已默认使用 daocloud 镜像源（见 6.2），无需处理；或配置 registry-mirrors |
| 构建报 `The engine "node" is incompatible ... camera-controls` | 传递依赖声明需要 node≥22，yarn 1 严格校验 | Dockerfile 已加 `--ignore-engines`（与项目 node≥20 声明一致），无需处理 |
| `JavaScript heap out of memory` | 构建内存不足 | 调大 Docker Desktop 内存（见 6.5） |
| 端口被占用（`port is already allocated`） | 宿主 8000 端口被占用 | 更换端口（见 6.3），或 `netstat -ano \| findstr 8000` 找到占用进程 |
| 页面打开但数据为空 | mock API 未注册 | 确认容器日志输出"已注册 N 个 mock 模块"；执行 5.1 节 curl 验证 |
| 3D 场景不显示 | 浏览器 WebGL 被禁用 | 开启浏览器硬件加速；更新显卡驱动 |
| 局域网无法访问 | Windows 防火墙拦截 | 放行 Docker Desktop 或对应端口 |
| 登录后一直加载 | mock API 异常 | `docker logs 3d-datacenter` 查看错误堆栈 |
| 治理健康检查返回 `DG-5001` | MySQL 未就绪 / `DG_DB_*` 配置错误 | 确认 `itop-db` 健康后重启；检查容器内 `DG_DB_HOST/PORT/USER/PASSWORD` |
| 治理页面提示 `DG-4030` | 角色无对应权限点或非授权机房 | 在「管理 → 数据权限」调整角色授权与用户数据范围 |
| 治理迁移失败 | 数据库账号无建表权限 | 授权 `itop_dg.*` DDL 权限后重启容器，迁移幂等可重试 |

---

## 九、对接真实后端

当前部署使用内置 mock 数据。若未来接入真实后端，无需改动前端代码（前端已统一走同源 `/api/**`），只需替换 API 层：

- 方案 A：修改 `scripts/mock-server.js`，将 `/api/**` 请求反向代理到真实后端地址；
- 方案 B：在 `docker-compose.yml` 中新增 nginx 容器，将 `/api` 转发至后端服务，静态资源仍由本容器提供；
- 方案 C：将 `mock-server.js` 中的 mock 路由注册逻辑替换为真实 API 实现。

---

## 十、部署相关文件清单

| 文件 | 说明 |
|------|------|
| `Dockerfile` | 多阶段构建定义（构建前端 + 打包 mock + 轻量运行时） |
| `docker-compose.yml` | 编排配置（端口、健康检查、重启策略） |
| `.dockerignore` | 构建上下文排除清单 |
| `scripts/bundle-mock.mjs` | 构建期脚本：esbuild 打包 mock/*.ts → mock-dist/mock-bundle.cjs |
| `scripts/mock-server.js` | 运行时服务：静态托管 + mock API + 健康检查 |
| `server/governance/**` | 治理模块后端（Express 路由、引擎、迁移 SQL、鉴权与审计） |
| `server/__tests__/**` | 治理模块单测与真实 MySQL 集成测试（`DG_TEST_DB=1` 启用） |
| `3D-datacenter一键启动.cmd` | **统一一键启动入口**：镜像已存在→直接启动；缺失但有离线包→`docker load` 导入启动；否则在线构建 |
| `start-datacenter.cmd` | 在线一键启动（自动拉起 Docker 引擎 → 构建 → 启动 → 打开浏览器） |
| `stop-datacenter.cmd` | 一键停止 |
| `deploy-offline/export-image.cmd` | 联网机导出离线镜像包（约 58 MB） |
| `docs/Docker部署指南.md` | 本文档 |
| `docs/3D-datacenter本地化部署调试文档.md` | 调试全过程记录 + **离线部署板块**（无网络环境部署方案） |

---

## 十一、本机部署实施记录（已验证）

以下为本方案在本机（Windows 10 Pro 19045，Docker Desktop 29.7.2，WSL2）的实际实施与验证结果：

| 阶段 | 结果 |
|------|------|
| Docker 引擎 | Docker Desktop 未运行时由一键脚本自动拉起，约 5 秒就绪 |
| 首次构建 | 成功，镜像 `3d-datacenter:local`（node:20-alpine + 产物约 200 MB） |
| 构建耗时 | 依赖安装约 5 分钟 + `max build` 约 55 秒（Mako 加速），后续构建命中缓存仅秒级 |
| mock API 打包 | 18 个 mock 模块 → 106 条 API 路由，产物 156 KB（esbuild） |
| 容器健康检查 | `healthy`（`/healthz` 返回 ok） |
| API 验证 | `/api/idc/dashboard/stats`、`/api/currentUser`、`/api/idc/datacenters`、`POST /api/login/account` 均返回正常数据 |
| 页面验证 | 首页 / 各路由预渲染页面 / JS 与 CSS 资源 / SPA 回退 均 200；未注册 API 正确返回 404 |
| 一键脚本 | `start-datacenter.cmd`、`stop-datacenter.cmd` 端到端实测通过 |

> 实施过程中遇到并解决的问题（供参考）：
> 1. 本机直连 Docker Hub 被阻断（DNS 污染）→ 基础镜像默认改走 daocloud 镜像源（`NODE_BASE` 可配置）；
> 2. node:20-alpine 内置 corepack 的 yarn shim 与全局安装 yarn 冲突 → `npm install -g yarn --force` 覆盖；
> 3. 传递依赖 camera-controls 声明 node≥22 导致 yarn 1 严格报错 → `--ignore-engines`（与项目 node≥20 声明一致）；
> 4. 中文 `.cmd` 在 cmd.exe 的 GBK 解析下乱码 → 一键脚本改用纯 ASCII 英文消息（文档仍为中文）。
