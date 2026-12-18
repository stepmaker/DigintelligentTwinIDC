/**
 * 供电路径根因分析（I2）
 *
 * 从目标节点沿 power_feed 逆向上溯到进线，输出供电路径与可疑根因：
 *   - 单路供电 / 缺失供电路径（拓扑不完整时明确标注，不臆造连接）
 *   - 上级回路异常、上级负载过高、容量裕度偏低
 *   - 电池后备能力风险（复用 SOH 与剩余寿命预测）
 *
 * 纯函数 rankCauses 便于单测；数值缺失一律显式返回，不以 0 冒充。
 */
const { query, toNumber, round, formatNow } = require('../common');
const { loadGraph } = require('./power-topology');
const { listCapacity } = require('./power-capacity');

const LEVEL_RANK = { critical: 0, warning: 1, info: 2 };
const MAX_CAUSES = 3;

function buildParentIndex(relations = []) {
  const map = new Map();
  for (const relation of relations) {
    if (!map.has(relation.dst_id)) map.set(relation.dst_id, []);
    map.get(relation.dst_id).push(relation.src_id);
  }
  return map;
}

/** 上溯供电路径：多路上游取第一条，遇环即停；返回根 → 目标顺序 */
function buildPath(graph, nodeId, parentMap) {
  const path = [];
  const seen = new Set();
  let current = String(nodeId);
  while (current && !seen.has(current)) {
    seen.add(current);
    const node = graph.nodeMap.get(current);
    if (node) path.push(node);
    const parents = parentMap.get(current) || [];
    if (parents.length === 0) break;
    current = String(parents[0]);
  }
  return path.reverse();
}

function percent(value) {
  const num = toNumber(value);
  return num === null ? '--' : `${round(num, 2)}%`;
}

/**
 * 根因排序（纯函数）
 *
 * @param {object} input
 * @param {Array} input.path 供电路径节点（含 nodeId/nodeName/nodeType/status/loadRate/marginPct/configured）
 * @param {Record<string, number>} input.feedCountByNode 每个节点的上游供电边数量
 * @param {Array} input.batteries 电池预测（assetId/batteryCode/healthScore/remainingDays/status）
 */
function rankCauses({ path = [], feedCountByNode = {}, batteries = [] } = {}) {
  const causes = [];
  const batteryByAsset = new Map();
  for (const battery of batteries) {
    if (!batteryByAsset.has(battery.assetId)) {
      batteryByAsset.set(battery.assetId, []);
    }
    batteryByAsset.get(battery.assetId).push(battery);
  }

  for (const node of path) {
    const nodeId = String(node.nodeId);
    const nodeName = node.nodeName || nodeId;
    const feeds = Number(feedCountByNode[nodeId] || 0);

    // 进线为天然根节点，缺入边属于正常；其余节点缺入边说明拓扑不完整
    if (node.nodeType !== 'acinput') {
      if (feeds === 0) {
        causes.push({
          code: 'missing_feed',
          level: 'warning',
          title: '供电路径缺失',
          summary: `${nodeName} 未配置上级供电关系，无法继续上溯根因`,
          nodeId,
          nodeName,
          evidence: [
            {
              type: 'topology',
              ref: nodeId,
              summary: '上游供电边 0 条，拓扑不完整',
            },
          ],
        });
      } else if (feeds === 1) {
        causes.push({
          code: 'single_feed',
          level: 'warning',
          title: '单路供电',
          summary: `${nodeName} 仅有 1 路上游供电，无冗余`,
          nodeId,
          nodeName,
          evidence: [
            {
              type: 'topology',
              ref: nodeId,
              summary: '上游供电边 1 条，缺失冗余路径',
            },
          ],
        });
      }
    }

    if (node.status === 'critical') {
      causes.push({
        code: 'upstream_abnormal',
        level: 'critical',
        title: '上级回路异常',
        summary: `${nodeName} 回路状态异常`,
        nodeId,
        nodeName,
        evidence: [
          { type: 'event', ref: nodeId, summary: '回路状态 = critical' },
        ],
      });
    }

    const loadRate = toNumber(node.loadRate);
    const marginPct = toNumber(node.marginPct);
    if (loadRate !== null && loadRate >= 80) {
      causes.push({
        code: 'upstream_overload',
        level: loadRate >= 90 ? 'critical' : 'warning',
        title: '上级负载过高',
        summary: `${nodeName} 负载率 ${percent(loadRate)}${
          node.configured ? '' : '（额定值缺失，来源为巡检值）'
        }`,
        nodeId,
        nodeName,
        evidence: [
          {
            type: 'metric',
            ref: nodeId,
            value: round(loadRate, 2),
            summary: `负载率 ${percent(loadRate)}，裕度 ${percent(marginPct)}`,
          },
        ],
      });
    } else if (marginPct !== null && marginPct < 20) {
      causes.push({
        code: 'capacity_margin',
        level: marginPct < 10 ? 'warning' : 'info',
        title: '容量裕度偏低',
        summary: `${nodeName} 剩余裕度 ${percent(marginPct)}`,
        nodeId,
        nodeName,
        evidence: [
          {
            type: 'metric',
            ref: nodeId,
            value: round(marginPct, 2),
            summary: `安全系数下剩余裕度 ${percent(marginPct)}`,
          },
        ],
      });
    }

    for (const battery of batteryByAsset.get(nodeId) || []) {
      const remainingDays = toNumber(battery.remainingDays);
      const healthScore = toNumber(battery.healthScore);
      if (battery.status === 'insufficient') {
        causes.push({
          code: 'battery_insufficient',
          level: 'info',
          title: '电池样本不足',
          summary: `${nodeName} 电池 ${battery.batteryCode} 缺少寿命预测样本`,
          nodeId,
          nodeName,
          evidence: [
            {
              type: 'forecast',
              ref: battery.batteryCode,
              summary: '投运日期/循环次数/容量保持率/内阻样本不足，未做寿命预测',
            },
          ],
        });
        continue;
      }
      const risky =
        ['critical', 'warning'].includes(battery.status) ||
        (remainingDays !== null && remainingDays < 180) ||
        (healthScore !== null && healthScore < 60);
      if (!risky) continue;
      const critical =
        battery.status === 'critical' ||
        (remainingDays !== null && remainingDays < 90) ||
        (healthScore !== null && healthScore < 60);
      causes.push({
        code: 'battery_risk',
        level: critical ? 'critical' : 'warning',
        title: '电池后备能力风险',
        summary: `${nodeName} 电池 ${battery.batteryCode} SOH ${percent(
          healthScore,
        )}，剩余 ${remainingDays ?? '--'} 天`,
        nodeId,
        nodeName,
        evidence: [
          {
            type: 'forecast',
            ref: battery.batteryCode,
            value: healthScore,
            summary: `SOH ${percent(healthScore)}（阈值 60%），剩余 ${
              remainingDays ?? '--'
            } 天`,
          },
        ],
      });
    }
  }

  causes.sort((a, b) => {
    const diff = (LEVEL_RANK[a.level] ?? 9) - (LEVEL_RANK[b.level] ?? 9);
    return diff !== 0 ? diff : a.code.localeCompare(b.code);
  });

  const summary = { critical: 0, warning: 0, info: 0, level: 'ok' };
  for (const cause of causes) {
    summary[cause.level] = (summary[cause.level] || 0) + 1;
  }
  if (summary.critical > 0) summary.level = 'critical';
  else if (summary.warning > 0) summary.level = 'warning';
  else if (summary.info > 0) summary.level = 'info';

  return {
    causes: causes.slice(0, MAX_CAUSES),
    totalCauses: causes.length,
    summary,
  };
}

async function loadBatteries(assetIds) {
  if (assetIds.length === 0) return [];
  const rows = await query(
    `SELECT asset_id, battery_code, health_score, remaining_days, status
       FROM ops_donghuan_battery
      WHERE deleted = 0
        AND asset_id IN (${assetIds.map(() => '?').join(', ')})`,
    assetIds,
  );
  return rows.map((row) => ({
    assetId: row.asset_id,
    batteryCode: row.battery_code,
    healthScore: toNumber(row.health_score),
    remainingDays: toNumber(row.remaining_days),
    status: row.status,
  }));
}

async function analyzeRca(nodeId) {
  const id = String(nodeId || '').trim();
  const graph = await loadGraph();
  const parentMap = buildParentIndex(graph.relations);
  const pathNodes = buildPath(graph, id, parentMap);

  if (pathNodes.length === 0) {
    return {
      nodeId: id,
      generatedAt: formatNow(),
      path: [],
      causes: [],
      totalCauses: 0,
      summary: { critical: 0, warning: 0, info: 0, level: 'ok' },
      sampleTime: null,
      evidence: {
        reason: '节点不在供电拓扑中，无法上溯供电路径',
        pathLength: 0,
        pathEdges: 0,
      },
    };
  }

  const pathIds = pathNodes.map((node) => String(node.nodeId));
  const [capacity, batteries] = await Promise.all([
    listCapacity({ assetIds: pathIds }),
    loadBatteries(pathIds),
  ]);
  const capacityByNode = new Map(
    (capacity.list || []).map((item) => [item.nodeId, item]),
  );

  const path = pathNodes.map((node) => {
    const nodeIdText = String(node.nodeId);
    const item = capacityByNode.get(nodeIdText);
    return {
      nodeId: nodeIdText,
      nodeName: node.nodeName || nodeIdText,
      nodeType: node.nodeType,
      status: node.status,
      loadRate: item?.loadRate ?? node.loadRate ?? null,
      marginPct: item?.marginPct ?? null,
      configured: Boolean(item && item.status === 'ok'),
    };
  });

  const feedCountByNode = {};
  for (const node of path) {
    feedCountByNode[node.nodeId] = (parentMap.get(node.nodeId) || []).length;
  }

  const ranked = rankCauses({ path, feedCountByNode, batteries });
  return {
    nodeId: id,
    generatedAt: formatNow(),
    path,
    causes: ranked.causes,
    totalCauses: ranked.totalCauses,
    summary: ranked.summary,
    sampleTime: capacity.sampleTime || null,
    evidence: {
      pathLength: path.length,
      pathEdges: path.reduce(
        (sum, node) => sum + (feedCountByNode[node.nodeId] || 0),
        0,
      ),
      batteries: batteries.length,
      topologyComplete: !ranked.causes.some(
        (cause) => cause.code === 'missing_feed',
      ),
    },
  };
}

module.exports = { rankCauses, analyzeRca };
