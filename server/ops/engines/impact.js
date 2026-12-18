/**
 * I2 影响分析（纯函数）：CI → 下游资产 → 业务服务/租户，计算影响面与等级。
 *
 * 下游传播规则：
 *   - depend：provider → dependent（provider 故障影响依赖方）；
 *   - contain：parent → child（机柜/机房故障影响内部设备）；
 *   - connect：双向（链路/对等影响）。
 * 每条服务影响都保留从根资产到映射资产的路径，作为证据链。
 */
const { traverse } = require('./topology-graph');

const CRITICALITY_LEVEL = { critical: 'critical', high: 'major', medium: 'warning', low: 'info' };
const LEVEL_WEIGHT = { critical: 4, major: 3, warning: 2, info: 1 };

function round(value, digits = 4) {
  if (!Number.isFinite(value)) return 0;
  const base = 10 ** digits;
  return Math.round(value * base) / base;
}

function maxLevel(levels) {
  return levels.reduce((current, level) => {
    return (LEVEL_WEIGHT[level] || 0) > (LEVEL_WEIGHT[current] || 0) ? level : current;
  }, 'info');
}

function normalizeServices(rows = []) {
  return rows
    .map((row) => ({
      id: row.id,
      serviceCode: row.serviceCode ?? row.service_code,
      serviceName: row.serviceName ?? row.service_name,
      assetId: String(row.assetId ?? row.asset_id),
      tenantCode: row.tenantCode ?? row.tenant_code ?? null,
      criticality: String(row.criticality || 'medium').toLowerCase(),
      ownerName: row.ownerName ?? row.owner_name ?? null,
      status: row.status === undefined ? 1 : Number(row.status),
    }))
    .filter((row) => row.serviceCode && row.assetId && row.status !== 0);
}

/**
 * @param {object} options
 * @param {string} options.rootAssetId
 * @param {object} options.graph
 * @param {Array} options.serviceMap ops_service_map 行
 * @param {number} [options.maxDepth=3]
 * @param {Record<string,string>} [options.alertLevelByAsset]
 */
function analyzeImpact({
  rootAssetId,
  graph,
  serviceMap = [],
  maxDepth = 3,
  alertLevelByAsset = {},
} = {}) {
  const rootId = String(rootAssetId || '');
  if (!rootId || !graph?.nodes?.has(rootId)) {
    return {
      assetId: rootId,
      affected: [],
      affectedCount: 0,
      services: [],
      serviceCount: 0,
      tenants: [],
      tenantCount: 0,
      level: 'info',
      evidenceCompleteRate: 0,
      evidence: { reason: '根资产不在拓扑中' },
    };
  }

  const downstream = traverse(graph, rootId, { direction: 'down', maxDepth });
  const affected = [];
  for (const [assetId, info] of downstream.entries()) {
    const node = graph.nodes.get(assetId) || { assetId };
    affected.push({
      assetId,
      assetName: node.assetName || assetId,
      datacenterCode: node.datacenterCode || null,
      cabinetCode: node.cabinetCode || null,
      domainCode: node.domainCode || null,
      hops: info.hops,
      path: [
        { from: rootId, to: rootId, relType: 'self', direction: 'self' },
        ...info.path,
      ],
    });
  }
  affected.sort((a, b) => a.hops - b.hops || a.assetId.localeCompare(b.assetId));

  const affectedMap = new Map(affected.map((item) => [item.assetId, item]));
  const services = normalizeServices(serviceMap)
    .filter((service) => affectedMap.has(service.assetId))
    .map((service) => {
      const hit = affectedMap.get(service.assetId);
      return {
        serviceCode: service.serviceCode,
        serviceName: service.serviceName,
        assetId: service.assetId,
        tenantCode: service.tenantCode,
        criticality: service.criticality,
        ownerName: service.ownerName,
        hops: hit.hops,
        path: hit.path,
        evidence: `根资产 ${rootId} → ${service.assetId}（${hit.hops} 跳）映射服务 ${service.serviceCode}`,
      };
    })
    .sort((a, b) => a.hops - b.hops || a.serviceCode.localeCompare(b.serviceCode));

  const tenants = [...new Set(services.map((service) => service.tenantCode).filter(Boolean))].sort();
  const levels = services.map((service) => CRITICALITY_LEVEL[service.criticality] || 'info');
  levels.push(...affected.map((item) => alertLevelByAsset[item.assetId]).filter(Boolean));
  const level = maxLevel(levels);
  const evidenceCompleteRate = affected.length === 0
    ? 0
    : round(affected.filter((item) => item.path.length > 0).length / affected.length);

  return {
    assetId: rootId,
    affected,
    affectedCount: affected.length,
    services,
    serviceCount: services.length,
    tenants,
    tenantCount: tenants.length,
    level,
    evidenceCompleteRate,
    evidence: {
      depth: maxDepth,
      affectedByHop: affected.reduce((acc, item) => {
        acc[`hop${item.hops}`] = (acc[`hop${item.hops}`] || 0) + 1;
        return acc;
      }, {}),
      serviceMapApplied: services.length,
    },
  };
}

module.exports = { CRITICALITY_LEVEL, LEVEL_WEIGHT, normalizeServices, analyzeImpact };
