/**
 * S6 数据地图模块
 *
 * 挂 /map 前缀：
 *   GET /map/search  地图检索（关键字 / 标签 / 实体类型 / 质量状态）
 *   GET /map/:id     地图详情（资产 + 标签 + 质量 + 血缘入口）
 *
 * 数据范围：非 admin 用户仅能看到 dg_user_scope 授权的机房数据。
 */
const express = require('express');
const { query } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { resolveScope, applyScope } = require('../engines/scope');

const MAX_PAGE_SIZE = 200;

function paging(req) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Number.parseInt(req.query.pageSize, 10) || 20),
  );
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function assetMapper(row) {
  return {
    id: row.id,
    entityType: row.entity_type,
    externalId: row.external_id,
    itopClass: row.itop_class,
    assetCode: row.asset_code,
    assetName: row.asset_name,
    managementIp: row.management_ip,
    datacenterCode: row.datacenter_code,
    cabinetCode: row.cabinet_code,
    status: row.status,
    owner: row.owner,
    qualityStatus: row.quality_status,
    lastSyncTime: row.last_sync_time,
  };
}

/** 按 itop_class 批量加载元数据标签（标签挂在元数据上，地图按 iTop 类关联） */
async function loadTagsByClass(itopClasses) {
  const classes = [...new Set((itopClasses || []).filter(Boolean))];
  const map = new Map();
  if (classes.length === 0) return map;

  const placeholders = classes.map(() => '?').join(',');
  const rows = await query(
    `SELECT DISTINCT m.itop_class, t.id, t.tag_code, t.tag_name, t.tag_group, t.color
       FROM dg_metadata m
       JOIN dg_tag_rel tr ON tr.metadata_id = m.id
       JOIN dg_tag t ON t.id = tr.tag_id
      WHERE m.deleted = 0 AND m.itop_class IN (${placeholders}) AND t.deleted = 0
      ORDER BY t.id`,
    classes,
  );
  for (const row of rows) {
    const list = map.get(row.itop_class) || [];
    if (!list.some((item) => item.id === row.id)) {
      list.push({
        id: row.id,
        tagCode: row.tag_code,
        tagName: row.tag_name,
        tagGroup: row.tag_group,
        color: row.color,
      });
    }
    map.set(row.itop_class, list);
  }
  return map;
}

const TAG_FILTER_SQL = `EXISTS (
  SELECT 1 FROM dg_metadata m
    JOIN dg_tag_rel tr ON tr.metadata_id = m.id
   WHERE m.deleted = 0 AND tr.tag_id = ? AND m.itop_class = a.itop_class
)`;

function buildMapWhere(params) {
  const where = ['a.deleted = 0'];
  const values = [];

  if (params.entityType) {
    where.push('a.entity_type = ?');
    values.push(params.entityType);
  }
  if (params.datacenterCode) {
    where.push('a.datacenter_code = ?');
    values.push(params.datacenterCode);
  }
  if (params.qualityStatus) {
    where.push('a.quality_status = ?');
    values.push(params.qualityStatus);
  }
  if (params.status) {
    where.push('a.status = ?');
    values.push(params.status);
  }
  if (params.tagId && /^\d+$/.test(String(params.tagId))) {
    where.push(TAG_FILTER_SQL);
    values.push(Number(params.tagId));
  }
  if (params.keyword) {
    where.push(
      '(a.asset_code LIKE ? OR a.asset_name LIKE ? OR a.serial_number LIKE ? OR a.management_ip LIKE ? OR a.cabinet_code LIKE ?)',
    );
    const like = `%${params.keyword}%`;
    values.push(like, like, like, like, like);
  }

  return { where, values };
}

function createMapRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));

  // 地图检索
  router.get(
    '/search',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const { where, values } = buildMapWhere(req.query);
      const scope = await resolveScope(req.ctx, 'a.datacenter_code');
      applyScope(where, values, scope);
      const clause = where.join(' AND ');

      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_asset a WHERE ${clause}`,
        values,
      );
      const rows = await query(
        `SELECT a.* FROM dg_asset a WHERE ${clause} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
        [...values, pageSize, offset],
      );

      const tagMap = await loadTagsByClass(rows.map((row) => row.itop_class));
      const list = rows.map((row) => ({
        ...assetMapper(row),
        tags: tagMap.get(row.itop_class) || [],
      }));

      success(
        res,
        {
          list,
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
          scoped: Boolean(scope),
        },
        req,
      );
    }),
  );

  // 地图详情
  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      if (!/^\d+$/.test(String(req.params.id))) {
        throw new AppError('DG-4001', 'id 非法');
      }
      const id = Number(req.params.id);

      const scope = await resolveScope(req.ctx, 'a.datacenter_code');
      const where = ['a.id = ?', 'a.deleted = 0'];
      const values = [id];
      applyScope(where, values, scope);

      const rows = await query(
        `SELECT a.* FROM dg_asset a WHERE ${where.join(' AND ')}`,
        values,
      );
      if (rows.length === 0) {
        throw new AppError('DG-4040', '资产不存在或不在数据范围内', 404);
      }
      const asset = rows[0];

      // 标签
      const tagMap = await loadTagsByClass([asset.itop_class]);
      const tags = tagMap.get(asset.itop_class) || [];

      // 元数据（同 iTop 类）
      const metadata = asset.itop_class
        ? await query(
            `SELECT id, entity_code, entity_name, itop_class, owner, quality_score, last_sync_time
               FROM dg_metadata
              WHERE deleted = 0 AND itop_class = ?
              ORDER BY id ASC`,
            [asset.itop_class],
          )
        : [];

      // 最近一次质量结果（按实体类型）
      const qualityRows = await query(
        `SELECT id, batch_id, entity_code, total_count, pass_count, fail_count, score,
                issues_json, start_time
           FROM dg_quality_result
          WHERE entity_code = ?
          ORDER BY start_time DESC
          LIMIT 1`,
        [asset.entity_type],
      );
      let quality = null;
      if (qualityRows.length > 0) {
        const row = qualityRows[0];
        let issues = [];
        try {
          const parsed = row.issues_json
            ? typeof row.issues_json === 'string'
              ? JSON.parse(row.issues_json)
              : row.issues_json
            : [];
          issues = Array.isArray(parsed)
            ? parsed.filter((item) => Number(item.assetId) === asset.id)
            : [];
        } catch {
          issues = [];
        }
        quality = {
          resultId: row.id,
          batchId: row.batch_id,
          score: Number(row.score),
          totalCount: row.total_count,
          passCount: row.pass_count,
          failCount: row.fail_count,
          startTime: row.start_time,
          assetIssues: issues,
        };
      }

      // 血缘入口：上下游边数
      const upRows = await query(
        `SELECT COUNT(*) AS c FROM dg_lineage
          WHERE downstream_type = 'asset' AND downstream_id = ?`,
        [String(asset.id)],
      );
      const downRows = await query(
        `SELECT COUNT(*) AS c FROM dg_lineage
          WHERE upstream_type = 'asset' AND upstream_id = ?`,
        [String(asset.id)],
      );

      success(
        res,
        {
          asset: assetMapper(asset),
          tags,
          metadata: metadata.map((row) => ({
            id: row.id,
            entityCode: row.entity_code,
            entityName: row.entity_name,
            itopClass: row.itop_class,
            owner: row.owner,
            qualityScore: row.quality_score === null ? null : Number(row.quality_score),
            lastSyncTime: row.last_sync_time,
          })),
          quality,
          lineage: {
            nodeType: 'asset',
            nodeId: String(asset.id),
            upstreamCount: Number(upRows[0]?.c || 0),
            downstreamCount: Number(downRows[0]?.c || 0),
          },
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createMapRouter,
  buildMapWhere,
  loadTagsByClass,
};
