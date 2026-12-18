# 3D-DataCenter

<div align="center">

**基于 Three.js 的数据中心 3D 可视化管理系统**

一个现代化的、功能强大的数据中心基础设施管理平台，提供沉浸式的 3D 可视化体验

[English](./README_EN.md) | 简体中文

[![React](https://img.shields.io/badge/React-19.1.0-61dafb?logo=react)](https://react.dev/)
[![Three.js](https://img.shields.io/badge/Three.js-0.182.0-000000?logo=three.js)](https://threejs.org/)
[![Ant Design](https://img.shields.io/badge/Ant%20Design-5.25.4-0170fe?logo=ant-design)](https://ant.design/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6.3-3178c6?logo=typescript)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/license-MIT-green)](./LICENSE)

</div>

## ✨ 特性

### 🎯 核心功能

- **🏢 数据中心管理** - 完整的数据中心层级管理，从数据中心到机柜到设备
- **📦 机柜可视化** - 真实的 3D 机柜视图，直观展示设备位置和状态
- **🔧 设备管理** - 支持服务器、交换机、路由器等各类设备的全生命周期管理
- **🔌 端口管理** - 详细的网络端口配置和连接关系管理
- **🌐 网络拓扑** - 可视化的网络拓扑图，清晰展示设备间的连接关系
- **📊 资源监控** - 实时监控 U 位使用率、设备状态等关键指标

### �️ 环境监控与能耗管理 (NEW)

- **📈 实时环境监控** - 温度、湿度实时监控与趋势分析
- **⚡ 能耗管理** - 功耗统计、PUE 计算、电费成本分析
- **🔥 3D 热力图** - 机柜温度热力图叠加层，直观显示机房温度分布
- **📉 碳排放统计** - 碳排放量计算与环保指标

### 🔔 告警中心 (NEW)

- **⚠️ 智能告警** - 多级别告警（紧急/错误/警告/信息）
- **📋 告警规则** - 自定义告警阈值和触发条件
- **📜 告警历史** - 完整的告警记录与处理追溯
- **✅ 快速确认** - 一键确认告警，高效处理

### �🎨 3D 可视化体验

- **🖱️ 交互式旋转** - 机柜和设备支持独立拖拽旋转，多角度查看
- **🎯 设备细节展示** - 点击设备可查看放大的 3D 模型，包括前后面板、端口分布
- **🎨 状态可视化** - 不同颜色直观展示设备运行状态（在线/离线/告警）
- **🔥 温度热力图** - 实时温度可视化，颜色映射（蓝→绿→黄→红）
- **⚡ 告警闪烁** - 告警设备动态闪烁效果，快速定位问题
- **📏 精确定位** - U 位标尺清晰标注，设备位置一目了然
- **🌈 真实光影** - 基于物理的渲染，提供接近真实的视觉效果

### 💻 技术亮点

- **⚛️ React 19** - 使用最新的 React 技术栈
- **🎮 Three.js + React Three Fiber** - 高性能 3D 渲染引擎
- **🎨 Ant Design Pro** - 企业级中后台设计体系
- **📱 响应式设计** - 完美适配各种屏幕尺寸
- **🔒 TypeScript** - 完整的类型安全保障
- **🎯 组件化架构** - 高度可复用的组件设计

## 📸 预览

### 仪表板
![仪表板](./screenshots/dashboard.png)

### 环境监控
![环境监控](./screenshots/environment.png)

### 告警中心
![告警中心](./screenshots/alert-center.png)

### 数据中心 3D 视图
![数据中心 3D 视图](./screenshots/datacenter-3d.png)

### 3D 热力图
![3D 热力图](./screenshots/heatmap-3d.png)

### 机柜 3D 视图
![机柜 3D 视图](./screenshots/cabinet-3d.png)

### 机柜平面布局图
![机柜平面布局图](./screenshots/cabinet.png)

### 设备接口图
![设备接口图](./screenshots/ports.png)

### 网络拓扑图
![网络拓扑图](./screenshots/topology.png)

## 🚀 快速开始

### 环境要求

- Node.js >= 20.0.0
- npm 或 yarn 或 pnpm

### 安装

```bash
# 克隆项目
git clone https://github.com/go-laoji/3d-datacenter.git

# 进入项目目录
cd 3d-datacenter

# 安装依赖
npm install
# 或
yarn
# 或
pnpm install
```

### 开发

```bash
# 启动开发服务器
npm start

# 启动开发服务器（无 Mock 数据）
npm run start:no-mock

# 启动开发服务器（连接测试环境）
npm run start:test
```

访问 [http://localhost:8000](http://localhost:8000) 查看应用。

### 构建

```bash
# 构建生产版本
npm run build

# 预览生产构建
npm run preview
```

## 🗄️ 数据治理模块（S0 基础设施）

治理模块内嵌于本工程运行时（Node + Express），数据存储在同实例 MySQL 的独立 schema `itop_dg`，不写 iTop 业务库。

```bash
# 1. 启动治理 API（监听 8008，供前端代理 /api/ 使用）
npm run dev:api

# 2. 另开终端启动前端
npm start

# 3. 健康检查
curl http://localhost:8008/api/governance/v1/health
# {"success":true,"data":{"service":"ok","db":"ok"}}
```

- 启动时自动执行 `server/governance/sql/*.sql` 迁移，版本记录在 `dg_schema_version`。
- 本机没有 MySQL 时，可设置 `DG_SKIP_MIGRATION=1` 跳过迁移；治理接口将返回 `DG-5001`，不影响存量功能。
- 环境变量见 `.env.example` 的 `DG_*` 分组（`DG_DB_HOST/PORT/NAME/USER/PASSWORD` 等）。
- 容器部署时由 `docker compose` 注入 `DG_DB_*`，并在 `一键部署.cmd` 中自动创建 `itop_dg` 库与授权。
- 实施阶段与验收标准见《数据治理模块设计开发实施方案（React + Express + MySQL · 可执行版）》。

已完成能力（S1-S6）：

| 阶段 | 能力 | 前端入口 |
| --- | --- | --- |
| S1 | 数据标准：字典 / 编码规范 / 值域 / 业务规则与试算 | 管理 → 数据标准 |
| S2 | 元数据采集：iTop 数据源、采集任务、采集日志、元数据与标签 | 管理 → 数据采集 / 元数据 |
| S3 | 资产台账、CSV 导出、变更审计与操作日志 | 管理 → 资产台账 / 审计 |
| S4 | 数据建模：实体、关系、字段映射与版本 | 管理 → 数据建模 |
| S5 | 清洗任务与规则、质量任务与评分、血缘递归查询 | 管理 → 数据处理 |
| S6 | 数据地图、角色权限矩阵、用户机房数据范围 | 管理 → 数据地图 / 数据权限 |

验收门禁（红线）：

```bash
npm run tsc          # 类型检查
npm run biome:lint   # 代码规范
npm test             # 单元测试（集成测试需 DG_TEST_DB=1 + 真实 MySQL）
npm run test:db      # 真实 MySQL 集成测试（连接 127.0.0.1:13306 的 itop_dg_test 库）
```

真实库集成测试前置条件：

1. `docker compose up -d itop-db`（已映射 `127.0.0.1:13306`，仅本机可访问）；
2. 首次执行前创建测试库：
   ```bash
   docker exec itop-db mysql -uroot -proot_pass -e "CREATE DATABASE IF NOT EXISTS itop_dg_test DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; GRANT ALL PRIVILEGES ON itop_dg_test.* TO 'itop'@'%';"
   ```
3. `npm run test:db` 会自动执行 `server/governance/sql/*.sql` 迁移，测试数据写入 `itop_dg_test`，不影响 `itop_dg` 业务库。

治理库表结构与种子数据在 `server/governance/sql/`，迁移幂等；权限点为 `governance:read|write|execute|export`，非 admin 角色按 `dg_user_scope` 限制机房范围。

## 🐳 独立工程部署（离线一键启动）

工程已按「独立交付、自主可控」组织，Docker 镜像与初始化数据全部内置在本目录中，**离线机器无需访问公网**即可完成部署。

### 一键部署（离线机器）

前置条件：目标机器已安装 Docker Desktop（安装包需随工程一起拷贝）。

```bat
REM 双击运行；自动完成：检查 Docker → 加载离线镜像 → 启动数据库
REM → 首次部署导入内置 iTop 数据与站点配置 → 启动前端 → 打开浏览器
一键部署.cmd
```

| 服务 | 地址 | 说明 |
| --- | --- | --- |
| 前端平台 | http://localhost:8000 | 登录账号 `admin / ant.design` |
| iTop 工单引擎 | http://localhost:8080 | 内置演示数据与 API 账号 |
| MySQL 8.0 | 容器内 `itop-db:3306` | iTop 专用，数据持久化在卷中 |
| MySQL 测试端口 | `127.0.0.1:13306` | 仅本机可访问，供 `npm run test:db` 使用 |

Web 镜像的选取顺序为：本地镜像 → `offline\images\3d-datacenter.tar` → 源码构建（仅在 `ALLOW_BUILD=1` 时启用）。
脚本会校验镜像内是否包含采集页面、统一资产引擎与 S5 迁移，过期镜像不会被静默使用。
修改代码后需要更新部署时，先执行 `set FORCE_BUILD=1` 再运行 `一键部署.cmd`，脚本会重建镜像并重启容器。
数据库迁移随容器启动自动执行，无需手工导入 SQL；脚本同时创建业务库 `itop_dg` 与测试库 `itop_dg_test`。

部署完成后脚本自动执行离线自检（容器健康、采集/清洗/质量/血缘页面、治理接口、迁移表结构、测试端口），并做跨模块数据一致性校验：机房/机柜引用完整性、清洗与质检结果对任务的关联、血缘节点类型与任务/资产节点映射。任一硬性校验失败会以非零码退出。也可单独运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify-deploy.ps1
```

### 离线部署后执行集成测试

在联网机器上构建并导出测试镜像（复用构建阶段的开发依赖，无需额外安装）：

```bat
set WITH_TEST_IMAGE=1
制作离线包.cmd
REM 产物：offline\images\3d-datacenter-test.tar
```

离线机器上部署时开启测试开关：

```bat
set RUN_TESTS=1
一键部署.cmd
```

脚本按以下顺序选择测试运行方式，全程无需公网：

1. 本机存在 `node_modules\.bin\vitest.cmd` → 执行 `npm run test:db`；
2. 存在 `3d-datacenter:test` 镜像或 `offline\images\3d-datacenter-test.tar` → 在测试容器内执行；
3. 都不存在 → 明确报错并提示补齐测试镜像。

测试固定连接容器内 `itop-db:3306` 的 `itop_dg_test` 库，不影响业务库 `itop_dg`。

### 制作离线包（联网机器）

```bat
REM 构建/收集镜像并导出至 offline\images（约 850 MB）
REM 需要离线执行集成测试时：set WITH_TEST_IMAGE=1
制作离线包.cmd
```

导出内容：

```
offline\
├── images\
│   ├── 3d-datacenter.tar       # 前端 + Mock API 镜像（3d-datacenter:local）
│   ├── 3d-datacenter-test.tar  # 可选：集成测试镜像（WITH_TEST_IMAGE=1）
│   ├── itop-patched.tar        # iTop 修补镜像（itop:patched）
│   └── mysql-8.0.tar           # MySQL 8.0 基础镜像
└── seed\
    ├── itop.sql              # iTop 初始化数据库（工单 / CI / API 账号）
    ├── config-itop.php       # iTop 站点配置（时区 Asia/Shanghai）
    └── env-production\       # iTop 编译产物
```

打包脚本在导出前会校验镜像是否包含采集页面、统一资产引擎与 S5 迁移，避免把过期镜像打进离线包。

把整个工程目录拷贝到离线机器，双击 `一键部署.cmd` 即可。部署过程不会发起任何公网请求（镜像、依赖、数据均来自本地）。

### 常用运维命令

```bat
docker compose ps                      # 查看服务状态
docker logs -f 3d-datacenter           # 前端日志
docker logs -f itop                    # iTop 日志
docker compose down                    # 停止服务（保留数据）
docker compose down -v                 # 停止并清空数据（重新部署时使用）
```

> 首次部署会自动导入 `offline\seed` 中的 iTop 数据，跳过 iTop Web 安装向导；若数据卷已存在数据，脚本不会覆盖。
> 部署末尾脚本会自动校验 iTop REST 认证（`workorder_api`），必要时重启一次 iTop 重试；随后把 `config-itop.php` 置为只读以消除 iTop 安全告警。
> 更多细节见 [docs/离线部署操作手册.md](./docs/离线部署操作手册.md)（完整离线部署 + 自检 + 集成测试 + 故障排查）、[docs/Docker部署指南.md](./docs/Docker部署指南.md) 与 [docs/3D-datacenter本地化部署调试文档.md](./docs/3D-datacenter本地化部署调试文档.md)。

### 验收截图

| 截图 | 说明 |
| --- | --- |
| [dashboard.jpg](./docs/screenshots/dashboard.jpg) | 登录后控制台（新 logo，无水印） |
| [workorder-list.jpg](./docs/screenshots/workorder-list.jpg) | 工单列表读取 iTop 真实数据 |
| [dependency-audit.jpg](./docs/screenshots/dependency-audit.jpg) | 依赖协议审计（48 项，全部允许） |


## 📦 项目结构

```
front/
├── config/              # UmiJS 配置
├── public/              # 静态资源
├── src/
│   ├── components/      # 公共组件
│   │   └── 3d/         # 3D 相关组件
│   │       ├── DeviceModels.tsx      # 设备 3D 模型
│   │       ├── PortRenderer3D.tsx    # 端口渲染器
│   │       └── ...
│   ├── pages/          # 页面组件
│   │   ├── Cabinet3D/       # 机柜 3D 视图
│   │   ├── Datacenter3D/    # 数据中心 3D 视图
│   │   ├── Topology/        # 网络拓扑图
│   │   └── ...
│   ├── services/       # API 服务
│   ├── utils/          # 工具函数
│   └── app.tsx         # 应用入口
├── types/              # TypeScript 类型定义
└── package.json
```

## 🎮 使用指南

### 数据中心管理

1. **创建数据中心** - 在数据中心页面添加新的数据中心
2. **添加机柜** - 为数据中心添加机柜，配置 U 位高度、位置等信息
3. **设备上架** - 在机柜中添加设备，指定起始和结束 U 位
4. **配置端口** - 为设备添加网络端口配置
5. **建立连接** - 创建设备间的网络连接关系

### 3D 视图操作

- **旋转视图** - 在机柜或设备上拖拽鼠标可旋转 3D 模型
- **选择设备** - 点击设备可查看详细信息和放大的 3D 模型
- **查看端口** - 旋转设备可查看前后面板的端口分布
- **切换视角** - 使用控制按钮切换不同的视角和显示模式

## 🛠️ 技术栈

### 前端框架
- [React 19](https://react.dev/) - 用户界面库
- [UmiJS 4](https://umijs.org/) - 企业级前端应用框架
- [Ant Design Pro](https://pro.ant.design/) - 开箱即用的中台前端/设计解决方案

### 3D 渲染
- [Three.js](https://threejs.org/) - JavaScript 3D 库
- [React Three Fiber](https://docs.pmnd.rs/react-three-fiber) - React 的 Three.js 渲染器
- [Drei](https://github.com/pmndrs/drei) - React Three Fiber 实用工具集

### UI 组件
- [Ant Design](https://ant.design/) - 企业级 UI 设计语言和 React 组件库
- [Ant Design Charts](https://charts.ant.design/) - 简单好用的 React 图表库
- [Lucide React](https://lucide.dev/) - 优雅的图标库

### 开发工具
- [TypeScript](https://www.typescriptlang.org/) - JavaScript 的超集
- [Biome](https://biomejs.dev/) - 快速的代码格式化和检查工具
- [Husky](https://typicode.github.io/husky/) - Git hooks 工具
- [Jest](https://jestjs.io/) - JavaScript 测试框架

## 🤝 贡献

我们欢迎所有形式的贡献！如果您想为项目做出贡献，请遵循以下步骤：

1. Fork 本仓库
2. 创建您的特性分支 (`git checkout -b feature/AmazingFeature`)
3. 提交您的更改 (`git commit -m 'Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 开启一个 Pull Request

### 开发规范

- 遵循项目的代码风格
- 确保代码通过 lint 检查：`npm run lint`
- 为新功能添加适当的测试
- 更新相关文档

## 📝 许可证

本项目采用 [MIT](./LICENSE) 许可证。

## 🙏 致谢

- [Three.js](https://threejs.org/) - 强大的 3D JavaScript 库
- [Ant Design](https://ant.design/) - 优秀的 React UI 库
- [React Three Fiber](https://docs.pmnd.rs/react-three-fiber) - 让 Three.js 在 React 中更易用

## 📧 联系方式

如果您有任何问题或建议，欢迎通过以下方式联系我们：

- 提交 [Issue](https://github.com/go-laoji/3d-datacenter/issues)

## 🌟 Star History

[![Star History Chart](https://api.star-history.com/svg?repos=go-laoji/3d-datacenter&type=Date)](https://star-history.com/#go-laoji/3d-datacenter&Date)

---

<div align="center">

**如果这个项目对您有帮助，请给我们一个 ⭐️ Star！**

Made with ❤️ by [go-laoji](https://github.com/go-laoji)

</div>
