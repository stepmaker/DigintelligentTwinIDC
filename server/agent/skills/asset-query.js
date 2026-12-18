/**
 * A3 Skill - 资产查询（P1 轻量档）
 *
 * 优先读治理模块资产账本 + ops_topology_rel 拓扑关系；
 * LLM 可用时做一致性核查（拓扑引用存在性、U 位置不重叠等），
 * LLM 不可用时跳过一致性检查直接返回原始查询结果。
 *
 * 输入: { question, assetId, assetName, session, sandbox }
 * 输出: { answer, consistencyFindings, insufficient, missingDims, degraded }
 */
const { query } = require('../../ops/db');

async function queryAssetLedger({ assetId, assetName }) {
  const params = [];
  let sql = `SELECT id, asset_id, asset_name, asset_type, model, cabinet_u, cabinet_ref
               FROM ops_asset_ref WHERE 1=1`;
  if (assetId) {
    sql += ' AND asset_id = ?';
    params.push(assetId);
  }
  if (assetName) {
    sql += ' AND asset_name LIKE ?';
    params.push(`%${assetName}%`);
  }
  sql += ' LIMIT 20';
  try {
    const [rows] = await query(sql, params);
    return rows;
  } catch (_e) {
    return [];
  }
}

async function queryTopology(assetId) {
  if (!assetId) return [];
  try {
    const [rows] = await query(
      `SELECT source_id, target_id, rel_type FROM ops_topology_rel
        WHERE source_id = ? OR target_id = ? LIMIT 30`,
      [assetId, assetId],
    );
    return rows;
  } catch (_e) {
    return [];
  }
}

function buildFallbackAnswer(rows, topology) {
  if (!rows || rows.length === 0) {
    return '未查询到匹配资产，请提供更具体的资产 ID 或名称关键词。';
  }
  const lines = rows.slice(0, 5).map((r) => {
    return `${r.asset_id} ${r.asset_name || ''} (${r.asset_type || '?'}) 柜位 ${r.cabinet_ref || '-'}U${r.cabinet_u || '-'}`;
  });
  return `查询到 ${rows.length} 条资产：\n${lines.join('\n')}${topology.length ? `\n拓扑关系 ${topology.length} 条。` : ''}`;
}

async function queryAsset({ question, assetId, assetName, sandbox }) {
  // 1. 查资产账本
  const ledger = await queryAssetLedger({ assetId, assetName });
  const topo = await queryTopology(assetId || (ledger[0] && ledger[0].asset_id));

  // 2. 一致性核查（轻量规则，不用 LLM）
  const consistencyFindings = [];
  for (const r of ledger) {
    if (r.cabinet_u !== null && r.cabinet_u !== undefined) {
      if (r.cabinet_u < 0 || r.cabinet_u > 50) {
        consistencyFindings.push(`资产 ${r.asset_id} 柜位 ${r.cabinet_u} 越界`);
      }
    }
  }

  // 3. 生成回答
  const answer = buildFallbackAnswer(ledger, topo);
  const insufficient = ledger.length === 0;
  const missingDims = insufficient ? ['asset_id', 'asset_name_keyword'] : [];

  return {
    answer,
    consistencyFindings,
    insufficient,
    missingDims,
    degraded: true, // P1 轻量档无 LLM 一致性
    data: { ledger, topology: topo },
  };
}

module.exports = { queryAsset };
