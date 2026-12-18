/**
 * 拓扑查询接口（方案 6.2）
 *
 *   GET /topology/nodes    拓扑节点列表（G6 渲染用）
 *   GET /topology/links    拓扑关系边
 *
 * 数据来源：ops_topology_rel + ops_network_link + ops_asset_ref
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');

function createTopologyRouter() {
  const router = express.Router();

  /** 构建节点查询：从 ops_network_node + ops_donghuan_point 去重 */
  router.get(
    '/topology/nodes',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const where = [];
      const params = [];
      if (req.query.assetId) {
        where.push('n.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.datacenterCode) {
        where.push('r.datacenter_code = ?');
        params.push(req.query.datacenterCode);
      }
      const clause = where.length ? `AND ${where.join(' AND ')}` : '';

      const rows = await query(
        `SELECT DISTINCT n.asset_id, n.asset_name, n.node_type,
                n.status, n.management_ip,
                r.datacenter_code, r.cabinet_code, r.domain_code
           FROM ops_network_node n
           LEFT JOIN ops_asset_ref r ON r.asset_id = n.asset_id AND r.deleted = 0
          WHERE 1=1 ${clause}
          ORDER BY n.node_type, n.asset_id`,
        params,
      );

      // 同时从设备快照补充（设备节点可能不是网络节点）
      const deviceRows = await query(
        `SELECT DISTINCT s.asset_id, s.asset_name,
                CASE WHEN s.power_status = 'on' THEN 'server' ELSE 'server' END AS node_type,
                CASE WHEN s.power_status = 'on' THEN 'up' ELSE 'down' END AS status,
                r.datacenter_code, r.cabinet_code, r.domain_code
           FROM ops_device_snapshot s
           LEFT JOIN ops_asset_ref r ON r.asset_id = s.asset_id AND r.deleted = 0
          WHERE 1=1 ${clause}
            AND s.asset_id NOT IN (SELECT asset_id FROM ops_network_node)`,
        params,
      );

      // 从拓扑关系补充 cabinet/contain 节点
      const relRows = await query(
        `SELECT DISTINCT t.dst_id AS asset_id, t.dst_type, t.rel_type
           FROM ops_topology_rel t
          WHERE t.deleted = 0 AND t.rel_type = 'contain' ${clause.replace(/^AND/, '').replace(/\?/g, '%')}
         UNION
         SELECT DISTINCT t.src_id AS asset_id, t.src_type, t.rel_type
           FROM ops_topology_rel t
          WHERE t.deleted = 0 AND t.rel_type = 'contain' ${clause.replace(/^AND/, '').replace(/\?/g, '%')}`,
        params,
      );

      const nodeSet = new Map();

      for (const row of rows) {
        nodeSet.set(row.asset_id, {
          id: row.asset_id,
          label: row.asset_name || row.asset_id,
          type: row.node_type || 'device',
          status: row.status || 'unknown',
          managementIp: row.management_ip,
          datacenterCode: row.datacenter_code,
          cabinetCode: row.cabinet_code,
          domainCode: row.domain_code,
        });
      }
      for (const row of deviceRows) {
        if (!nodeSet.has(row.asset_id)) {
          nodeSet.set(row.asset_id, {
            id: row.asset_id,
            label: row.asset_name || row.asset_id,
            type: row.node_type || 'server',
            status: row.status || 'unknown',
            datacenterCode: row.datacenter_code,
            cabinetCode: row.cabinet_code,
            domainCode: row.domain_code,
          });
        }
      }

      success(res, { nodes: Array.from(nodeSet.values()) }, req);
    }),
  );

  /** 拓扑关系：ops_network_link + ops_topology_rel */
  router.get(
    '/topology/links',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const where = ['l.deleted = 0'];
      const params = [];
      if (req.query.assetId) {
        where.push('(l.a_asset_id = ? OR l.b_asset_id = ?)');
        params.push(req.query.assetId, req.query.assetId);
      }
      const clause = where.join(' AND ');

      // 网络链路
      const linkRows = await query(
        `SELECT l.a_asset_id AS source, l.b_asset_id AS target,
                'connect' AS rel_type, l.link_type, l.status, l.link_key AS \`key\`
           FROM ops_network_link l
          WHERE ${clause}`,
        params,
      );

      // 拓扑自定义关系（contain 等）
      const relRows = await query(
        `SELECT t.src_id AS source, t.dst_id AS target, t.rel_type,
                t.source AS link_type, NULL AS status, CONCAT(t.src_type, ':', t.src_id, '->', t.dst_type, ':', t.dst_id) AS \`key\`
           FROM ops_topology_rel t
          WHERE t.deleted = 0 ${req.query.assetId ? 'AND (t.src_id = ? OR t.dst_id = ?)' : ''}`,
        req.query.assetId ? [req.query.assetId, req.query.assetId] : [],
      );

      success(
        res,
        {
          links: [
            ...linkRows.map((r) => ({
              source: r.source,
              target: r.target,
              relType: r.rel_type,
              linkType: r.link_type,
              status: r.status,
              key: r.key,
            })),
            ...relRows.map((r) => ({
              source: r.source,
              target: r.target,
              relType: r.rel_type,
              linkType: r.link_type,
              status: r.status,
              key: r.key,
            })),
          ],
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = { createTopologyRouter };
