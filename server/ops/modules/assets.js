/**
 * 资产投影接口（方案 5.2 / 6.1 / 步骤 0.x 资产同步）
 *
 *   GET  /assets        只读查询 ops_asset_ref 投影（分页 + 过滤）
 *   POST /assets/sync   手动触发：从治理库 itop_dg.dg_asset 刷新投影
 *
 * 约束（方案 1.2 / 10.1）：
 *   - 运维侧只读 dg_asset，不重复同步 iTop，不修改治理主数据；
 *   - 投影主键 asset_id = dg_asset.external_id，缺失时回退 asset_code；
 *   - 同步为幂等 upsert；治理侧已删除的资产在投影中逻辑删除（不物理删除）；
 *   - 治理库无数据时不执行删除，避免误清空投影。
 */
const express = require('express');
const { query, getGovernanceSchema } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { paging, normalizeKeyword } = require('../common/utils');

const ASSET_TYPES = ['datacenter', 'cabinet', 'device'];
const DOMAINS = ['device', 'donghuan', 'storage', 'network', 'security', 'compute'];

/**
 * itop_class / entity_type → 运维域编码。
 * 服务器归 device 域（与方案 1.2「设备运维：服务器」一致，且匹配演示 CPU 规则域）。
 */
function domainExpr() {
  return `CASE
    WHEN a.itop_class IN ('Server', 'PC') THEN 'device'
    WHEN a.itop_class = 'NetworkDevice' THEN 'network'
    ELSE NULL
  END`;
}

const assetMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetCode: row.asset_code,
  assetName: row.asset_name,
  assetType: row.asset_type,
  itopClass: row.itop_class,
  domainCode: row.domain_code,
  datacenterCode: row.datacenter_code,
  cabinetCode: row.cabinet_code,
  status: row.status,
  syncTime: row.sync_time,
  updateTime: row.update_time,
});

/**
 * 从治理库 dg_asset 刷新 ops_asset_ref 投影（幂等）。
 * 返回 { source, upserted, removed }。
 */
async function projectAssetsFromGovernance(logger = console) {
  const schema = getGovernanceSchema();
  const idExpr = "COALESCE(NULLIF(TRIM(a.external_id), ''), a.asset_code)";

  // 1. 取治理侧资产主键集合：
  //    - activeIds 为当前有效资产；knownIds 含逻辑删除行，代表「治理侧曾经拥有的资产」。
  //    - 只有 knownIds 中的资产才属于治理投影，才能在治理侧删除后从投影中移除；
  //      电源/算力/存储等模块自有资产（仅存在于 ops_asset_ref，不在 dg_asset）
  //      不得被投影删除，否则会破坏其领域内引用（电路/测点/电池/告警等）。
  const source = await query(
    `SELECT ${idExpr} AS asset_id, a.deleted
       FROM \`${schema}\`.dg_asset a
      WHERE ${idExpr} IS NOT NULL`,
  );
  const activeIds = source
    .filter((r) => Number(r.deleted) === 0)
    .map((r) => r.asset_id)
    .filter(Boolean);
  const knownIds = source.map((r) => r.asset_id).filter(Boolean);

  // 2. 幂等 upsert（跨库 INSERT ... SELECT，同实例 itop 用户对两库均有权限）
  const upsertSql = `
    INSERT INTO ops_asset_ref
      (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
       datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
    SELECT
      ${idExpr},
      a.asset_code,
      LEFT(a.asset_name, 128),
      a.entity_type,
      a.itop_class,
      ${domainExpr()},
      a.datacenter_code,
      a.cabinet_code,
      a.status,
      NOW(), NOW(), NOW(), 0
    FROM \`${schema}\`.dg_asset a
    WHERE a.deleted = 0
      AND ${idExpr} IS NOT NULL
    ON DUPLICATE KEY UPDATE
      asset_code = VALUES(asset_code),
      asset_name = VALUES(asset_name),
      asset_type = VALUES(asset_type),
      itop_class = VALUES(itop_class),
      -- 治理侧无法推导域（电源/算力/存储等资产 itop_class 为空）时，
      -- 保留运维侧已登记的 domain_code，避免被置空导致域内数据失联
      domain_code = COALESCE(VALUES(domain_code), domain_code),
      datacenter_code = VALUES(datacenter_code),
      cabinet_code = VALUES(cabinet_code),
      status = VALUES(status),
      sync_time = VALUES(sync_time),
      update_time = VALUES(update_time),
      deleted = 0`;
  await query(upsertSql);

  // 3. 治理侧已删除的资产 → 投影逻辑删除
  //    范围限定为「治理侧曾经拥有、但当前已删除」的资产（knownIds - activeIds），
  //    仅当治理侧确实同步过数据（knownIds 非空）时执行，避免误清空。
  let removed = 0;
  if (knownIds.length > 0) {
    const placeholders = knownIds.map(() => '?').join(',');
    const delResult = await query(
      `UPDATE ops_asset_ref
          SET deleted = 1, update_time = NOW()
        WHERE deleted = 0
          AND asset_id IN (${placeholders})
          AND asset_id NOT IN (${activeIds.length > 0 ? activeIds.map(() => '?').join(',') : 'NULL'})`,
      activeIds.length > 0 ? [...knownIds, ...activeIds] : knownIds,
    );
    removed = Number(delResult.changedRows || 0);
  }

  const stats = { source: activeIds.length, refreshed: activeIds.length, removed };
  logger.info?.(
    `[ops-asset] 资产投影完成：来源 ${stats.source}，刷新 ${stats.refreshed}，移除 ${stats.removed}`,
  );
  return stats;
}

function createAssetsRouter() {
  const router = express.Router();

  router.get(
    '/',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];
      const { assetType, domainCode, datacenterCode, cabinetCode, keyword } = req.query;
      if (assetType) {
        where.push('asset_type = ?');
        params.push(assetType);
      }
      if (domainCode) {
        where.push('domain_code = ?');
        params.push(domainCode);
      }
      if (datacenterCode) {
        where.push('datacenter_code = ?');
        params.push(datacenterCode);
      }
      if (cabinetCode) {
        where.push('cabinet_code = ?');
        params.push(cabinetCode);
      }
      if (keyword) {
        where.push('(asset_name LIKE ? OR asset_code LIKE ? OR asset_id LIKE ?)');
        const kw = normalizeKeyword(keyword);
        params.push(kw, kw, kw);
      }
      const whereSql = where.join(' AND ');
      const [countRows, listRows] = await Promise.all([
        query(`SELECT COUNT(*) AS total FROM ops_asset_ref WHERE ${whereSql}`, params),
        query(
          `SELECT id, asset_id, asset_code, asset_name, asset_type, itop_class,
                  domain_code, datacenter_code, cabinet_code, status, sync_time, update_time
             FROM ops_asset_ref
            WHERE ${whereSql}
            ORDER BY asset_type, asset_id
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
      ]);
      success(
        res,
        {
          list: listRows.map(assetMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/sync',
    requireOpsPerm('ops:execute'),
    asyncHandler(async (req, res) => {
      const stats = await projectAssetsFromGovernance();
      success(res, stats, req);
    }),
  );

  return router;
}

module.exports = {
  createAssetsRouter,
  projectAssetsFromGovernance,
  ASSET_TYPES,
  DOMAINS,
};
