/**
 * 智慧运维模块 Router 汇总
 *
 * 挂载点：/api/ops/v1（由 server/create-app.js 在 server/ops/index.js 存在时自动挂载）
 * 阶段：
 *   P0：路由骨架 / 鉴权 / 采集与指标模板 / 告警
 *   P1：动环/网络/SNMP/Modbus 深化
 *   P2：存储/安全/算力/拓扑/报表 + 治理联动 + VM 可选
 */
const express = require('express');
const { checkOpsDb } = require('./db');
const { getOpsConfig } = require('./config');
const { success, fail, errorHandler, asyncHandler } = require('./middleware/errors');
const { authenticateOps } = require('./middleware/auth');
const { opsOperationLogMiddleware } = require('./middleware/audit');
const { createCollectRouter } = require('./modules/collect');
const { createAssetsRouter } = require('./modules/assets');
const { createMetricRouter } = require('./modules/metric');
const { createAlertRouter } = require('./modules/alert');
const { createLinkageRouter } = require('./modules/linkage');
const { createOverviewRouter } = require('./modules/overview');
const { createDeviceRouter } = require('./modules/device');
const { createDonghuanRouter } = require('./modules/donghuan');
// P2 新增：
const { createStorageRouter } = require('./modules/storage');
const { createNetworkRouter } = require('./modules/network');
const { createSecurityRouter } = require('./modules/security');
const { createComputeRouter } = require('./modules/compute');
const { createTopologyRouter } = require('./modules/topology');
const { createReportRouter } = require('./modules/report');
// P2-4：平台自监控
const { createMonitorRouter } = require('./modules/monitor');
// I0：场景与数据准备
const { createSceneRouter } = require('./modules/scene');
const { createModelRouter } = require('./modules/model');
const { createKnowledgeRouter } = require('./modules/knowledge');
const { createEffectRouter } = require('./modules/effect');
// I1：感知增强
const { createPerceptionRouter } = require('./modules/perception');
// I2：诊断与预测
const { createDiagnosisRouter } = require('./modules/diagnosis');
// I3：决策与执行
const { createDecisionRouter } = require('./modules/decision');
// I4：自适应与运营
const { createAdaptiveRouter } = require('./modules/adaptive');
const { hasSecretKey } = require('./linkage/credential');
const { registerOpsMetadata } = require('./linkage/dg');
const { createLogger } = require('../logger');

const logger = createLogger({ module: 'ops' });

let secretKeyWarned = false;
let vmHealthWarned = false;

function createOpsRouter() {
  const router = express.Router();
  const { db, metric } = getOpsConfig();

  // 主密钥缺失不阻塞启动，但凭据读写会被拒绝（OPS-5031）
  if (!secretKeyWarned && !hasSecretKey()) {
    secretKeyWarned = true;
    logger.warn(
      '未配置有效的 OPS_SECRET_KEY（32 字节 base64），凭据写入与解密已禁用',
    );
  }

  // VictoriaMetrics 可选健康提示
  if (metric.store === 'vm' && !vmHealthWarned) {
    vmHealthWarned = true;
    logger.info('MetricStore=vm，已启用 VictoriaMetrics 后端');
  }

  // 健康检查不鉴权：数据库不可用时仍返回可诊断结构
  router.get(
    '/health',
    asyncHandler(async (req, res) => {
      const result = { service: 'ok' };
      try {
        await checkOpsDb();
        result.db = 'ok';
        result.schema = db.database;
      } catch (error) {
        res.status(503).json({
          success: false,
          errorCode: 'OPS-5001',
          errorMessage: `数据库不可用: ${error.message}`,
          traceId: req.traceId,
          data: { service: 'ok', db: 'down', schema: db.database },
        });
        return;
      }

      // 可选：VM 健康
      if (metric.store === 'vm') {
        try {
          const vm = require('./engines/vm-metric-store');
          const health = await vm.healthCheck();
          result.vm = health.ok ? 'ok' : `unavailable: ${health.reason}`;
        } catch (e) {
          result.vm = `error: ${e.message}`;
        }
      }

      result.metricStore = metric.store;
      result.snapshotMode = metric.snapshotMode;
      success(res, result, req);
    }),
  );

  // 元数据注册触发接口（P2 步骤 2.3）—— 运维自动把指标/血缘上报治理
  router.post(
    '/linkage/dg/metadata',
    asyncHandler(async (req, res) => {
      // 需要 ops:execute 权限
      const { requireOpsPerm } = require('./middleware/auth');
      await requireOpsPerm('ops:execute')(req, res, async () => {
        const result = await registerOpsMetadata(db.pool, req.body || {});
        success(res, result, req);
      });
    }),
  );

  router.use(authenticateOps);
  router.use(opsOperationLogMiddleware());

  // 采集源 / 任务 / 日志
  router.use('/collect', createCollectRouter());

  // 指标模板、趋势查询、最新值
  router.use('/metrics', createMetricRouter());

  // 资产投影（只读 dg_asset 投影 + 手动同步）
  router.use('/assets', createAssetsRouter());

  // 设备快照 / 故障台账
  router.use(createDeviceRouter());

  // 动环点位 / 配电
  router.use(createDonghuanRouter());

  // --- P2 新增域路由 --------------------------------------------------------

  // 存储运维
  router.use(createStorageRouter());

  // 网络运维（节点/端口/链路/备份/LLDP发现）
  router.use(createNetworkRouter());

  // 安全运维（事件/基线）
  router.use(createSecurityRouter());

  // 算力运维（节点/虚机/配额/超配检测）
  router.use(createComputeRouter());

  // 拓扑查询
  router.use(createTopologyRouter());

  // 运维报表与台账
  router.use(createReportRouter());

  // P2-4 平台自监控（调度延迟/慢查询/采集失败率/执行失败率）
  router.use(createMonitorRouter());

  // I0：智能场景、评估集、模型登记、知识与效果基线
  router.use(createSceneRouter());
  router.use(createModelRouter());
  router.use(createKnowledgeRouter());
  router.use(createEffectRouter());

  // I1：动态基线、异常、日志、灰度与告警证据
  router.use(createPerceptionRouter());

  // I2：拓扑 RCA、影响分析、容量/部件预测与服务映射
  router.use(createDiagnosisRouter());

  // I3：事件、决策、Runbook、受控执行、接管回退、灰度与 L 指标
  router.use(createDecisionRouter());

  // I4：漂移、再训练、知识沉淀、自治认证、复盘与 A4 例外
  router.use(createAdaptiveRouter());

  // --- 核心域 ---------------------------------------------------------------

  // 告警规则、告警列表、确认/清除/关闭
  router.use(createAlertRouter());

  // iTop 工单联动、3D 状态
  router.use(createLinkageRouter());

  // 运维总览
  router.use(createOverviewRouter());

  // --- 兜底 404 ------------------------------------------------------------
  router.use((req, res) => {
    fail(res, req, 'OPS-4040', '运维接口不存在', 404);
  });

  router.use(errorHandler);

  return router;
}

module.exports = { createOpsRouter };
