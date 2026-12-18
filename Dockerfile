# syntax=docker/dockerfile:1
# ============================================================================
# 3D-DataCenter 生产部署镜像
# 阶段一：构建前端产物（dist/）+ 打包 mock API（mock-dist/）
# 阶段二：轻量运行时（Express 托管静态资源 + /api mock 接口）
#
# 中国大陆网络环境加速构建（可选）：
#   docker compose build --build-arg NPM_REGISTRY=https://registry.npmmirror.com \
#                        --build-arg NODE_BASE=docker.m.daocloud.io/library/node:20-alpine
#
# 构建缓存：yarn/npm 下载缓存使用 BuildKit cache mount，重复构建不再全量下载。
# 源码指纹：SOURCE_STAMP 由部署/打包脚本计算并写入 /app/.source-stamp，
#           用于识别“镜像是否落后于源码”，防止导出/部署过期镜像。
# 快速路径：本机已完成 npm run build 时，可用 Dockerfile.fast 跳过镜像内前端构建。
# ============================================================================

# 基础镜像可通过 NODE_BASE 覆盖，用于网络受限环境（默认官方 Docker Hub）
ARG NODE_BASE=docker.io/library/node:20-alpine

# ---------- 阶段一：构建 ----------
FROM ${NODE_BASE} AS builder

ARG NPM_REGISTRY=https://registry.npmjs.org/

WORKDIR /app

# 跳过 husky 的 git 钩子安装（容器内无 .git）
ENV HUSKY=0 \
    NODE_OPTIONS=--max-old-space-size=4096

# 先复制依赖清单，最大化利用 Docker 层缓存
COPY package.json yarn.lock .npmrc ./

# --force：覆盖镜像内置的 corepack yarn shim
# --ignore-engines：对齐 npm 行为（传递依赖 camera-controls 声明 node>=22，
#                    但项目本身声明 node>=20，yarn 1 对 engines 严格报错）
# cache mount：/opt/yarn-cache 持久化下载缓存，lockfile 变化时无需重新下载全部依赖
RUN --mount=type=cache,target=/opt/yarn-cache \
    --mount=type=cache,target=/root/.npm \
    npm install -g yarn@1.22.22 --registry=${NPM_REGISTRY} --force \
    && yarn config set registry ${NPM_REGISTRY} \
    && yarn install --frozen-lockfile --ignore-engines --network-timeout 600000 --cache-folder /opt/yarn-cache

COPY . .

# 构建前端生产产物（dist/）
RUN yarn build

# 将 mock/*.ts 打包为独立 API 模块（Umi 生产构建不包含 mock）
RUN node scripts/bundle-mock.mjs

# 生成完整依赖审计报告（运行时镜像只装 express，无法扫描开发依赖）
RUN node scripts/audit-deps.js

# ---------- 阶段二：运行时（默认最终阶段） ----------
FROM ${NODE_BASE} AS runtime

ENV NODE_ENV=production \
    PORT=8000 \
    ITOP_BASE_URL=http://itop:80 \
    ITOP_API_USER=workorder_api \
    ITOP_API_KEY=changeme \
    SYNC_INTERVAL_MIN=5 \
    TZ=Asia/Shanghai

WORKDIR /app

# 运行时仅需 express（HTTP 服务）、mockjs（mock 数据生成）、mysql2（治理库访问）
# 以及 SNMP/Modbus 协议采集支持（纯 JS，无原生编译）
RUN --mount=type=cache,target=/root/.npm \
    npm init -y >/dev/null 2>&1 \
    && npm install --omit=dev --no-audit --no-fund \
       express@^4 mockjs@^1 mysql2@^3 \
       snmp-native@^1 modbus-serial@^8

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/mock-dist ./mock-dist
COPY --from=builder /app/data/dependency-audit.json ./dependency-audit.json
COPY scripts/mock-server.js ./scripts/mock-server.js
# CI 同步脚本（运行时镜像无 mock/ts-node，脚本会自动回退到 /api 数据源）
COPY scripts/sync-itop-ci.js ./scripts/sync-itop-ci.js
# 数据治理服务（含迁移 SQL）
COPY server ./server

EXPOSE 8000

# 源码指纹：部署/打包脚本构建时传入，用于过期镜像检测（无指纹的旧镜像会被判定过期并重建）
ARG SOURCE_STAMP=unknown
RUN echo "${SOURCE_STAMP}" > /app/.source-stamp

CMD ["node", "scripts/mock-server.js"]

# ---------- 测试阶段：离线真实 MySQL 集成测试 ----------
# 直接复用 builder（含 devDependencies 与源码），无需重复安装依赖。
# 构建：docker compose --profile test build 3d-datacenter-test
# 导出：docker save 3d-datacenter:test -o offline\images\3d-datacenter-test.tar
FROM builder AS test

ENV DG_TEST_DB=1 \
    DG_DB_HOST=itop-db \
    DG_DB_PORT=3306 \
    DG_DB_USER=itop \
    DG_DB_NAME=itop_dg_test \
    OPS_TEST_DB=1 \
    OPS_DB_HOST=itop-db \
    OPS_DB_PORT=3306 \
    OPS_DB_USER=itop \
    OPS_DB_NAME=itop_ops_test \
    TZ=Asia/Shanghai

CMD ["npx", "vitest", "run", "server/__tests__", "--no-file-parallelism", "--pool=forks", "--testTimeout=30000"]
