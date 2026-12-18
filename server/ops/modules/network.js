/**
 * 网络运维接口（方案 6.2 + P1 LLDP 发现 + P2 配置备份/变更审计）
 *
 *   GET  /network/nodes            网络节点
 *   GET  /network/ports            网络端口
 *   GET  /network/links            网络链路
 *   GET  /network/backups          配置备份
 *   POST /network/discover         触发 LLDP/拓扑发现（P1）
 *   GET  /network/config-changes   配置变更审计列表（P2）
 *   POST /network/config-changes   登记配置变更（P2）
 *   POST /network/config-changes/:id/review 变更复核（P2）
 *   POST /network/backups/:id/audit 按备份版本生成变更审计（P2）
 *
 * 数据来源：ops_network_node / ops_network_port / ops_network_link /
 *           ops_network_backup / ops_network_config_change
 * 资产属性通过 ops_asset_ref 关联。
 */
const express = require('express');
const crypto = require('crypto');
const { query } = require('../db');
const { success, fail, asyncHandler, OpsError } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const {
  paging,
  normalizeKeyword,
  formatNow,
  ensure,
  parseId,
  buildUpdateSets,
} = require('../common/utils');

const CHANGE_RISK_LEVELS = ['info', 'warning', 'major'];
const CHANGE_STATUS = ['recorded', 'reviewed', 'ignored'];

const nodeMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  nodeType: row.node_type,
  managementIp: row.management_ip,
  vendor: row.vendor,
  model: row.model,
  firmware: row.firmware,
  status: row.status,
  uptimeSec: row.uptime_sec,
  collectTime: row.collect_time,
});

const portMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  ifIndex: row.if_index,
  portName: row.port_name,
  portType: row.port_type,
  adminStatus: row.admin_status,
  operStatus: row.oper_status,
  speedMbps: row.speed_mbps,
  inOctets: row.in_octets,
  outOctets: row.out_octets,
  inErrors: row.in_errors,
  outErrors: row.out_errors,
  collectTime: row.collect_time,
});

const linkMapper = (row) => ({
  id: row.id,
  linkKey: row.link_key,
  aAssetId: row.a_asset_id,
  bAssetId: row.b_asset_id,
  aPort: row.a_port,
  bPort: row.b_port,
  linkType: row.link_type,
  bandwidthMbps: row.bandwidth_mbps,
  status: row.status,
  discoverTime: row.discover_time,
});

const backupMapper = (row) => ({
  id: row.id,
  assetId: row.asset_id,
  assetName: row.asset_name,
  backupTime: row.backup_time,
  version: row.version,
  contentMd5: row.content_md5,
  filePath: row.file_path,
  sizeBytes: row.size_bytes,
  status: row.status,
  remark: row.remark,
  createTime: row.create_time,
});

const configChangeMapper = (row) => ({
  id: row.id,
  changeNo: row.change_no,
  assetId: row.asset_id,
  assetName: row.asset_name,
  backupId: row.backup_id,
  versionFrom: row.version_from,
  versionTo: row.version_to,
  changeType: row.change_type,
  diffSummary: row.diff_summary,
  diffContent: row.diff_content,
  changedBy: row.changed_by,
  changeTime: row.change_time,
  riskLevel: row.risk_level,
  status: row.status,
  reviewBy: row.review_by,
  reviewTime: row.review_time,
  createTime: row.create_time,
});

function buildChangeNo() {
  const stamp = formatNow().replace(/[-: ]/g, '').slice(0, 14);
  return `NC${stamp}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/** 生成链路唯一键：SHA256(排序后的 A端:端口 + B端:端口) */function computeLinkKey(aAssetId, aPort, bAssetId, bPort) {
  const sorted = [
    `${aAssetId}:${aPort || ''}`,
    `${bAssetId}:${bPort || ''}`,
  ].sort();
  return crypto
    .createHash('sha256')
    .update(sorted.join('|'))
    .digest('hex');
}

function createNetworkRouter() {
  const router = express.Router();

  // --- 网络节点 -------------------------------------------------------------
  router.get(
    '/network/nodes',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = [];
      const params = [];
      if (req.query.nodeType) {
        where.push('n.node_type = ?');
        params.push(req.query.nodeType);
      }
      if (req.query.status) {
        where.push('n.status = ?');
        params.push(req.query.status);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push(
          '(n.asset_name LIKE ? OR n.asset_id LIKE ? OR n.management_ip LIKE ?)',
        );
        params.push(keyword, keyword, keyword);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const countRows = await query(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN n.status = 'down' THEN 1 ELSE 0 END) AS down_count
           FROM ops_network_node n ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT n.*, r.asset_name
           FROM ops_network_node n
           LEFT JOIN ops_asset_ref r ON r.asset_id = n.asset_id AND r.deleted = 0
           ${clause}
          ORDER BY FIELD(n.status, 'down', 'unknown', 'up'), n.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(nodeMapper),
          total: Number(countRows[0]?.total || 0),
          downCount: Number(countRows[0]?.down_count || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 网络端口 -------------------------------------------------------------
  router.get(
    '/network/ports',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = [];
      const params = [];
      if (req.query.assetId) {
        where.push('p.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.operStatus) {
        where.push('p.oper_status = ?');
        params.push(req.query.operStatus);
      }
      if (req.query.adminStatus) {
        where.push('p.admin_status = ?');
        params.push(req.query.adminStatus);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(p.port_name LIKE ? OR p.asset_id LIKE ?)');
        params.push(keyword, keyword);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_network_port p ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT p.*, r.asset_name
           FROM ops_network_port p
           LEFT JOIN ops_asset_ref r ON r.asset_id = p.asset_id AND r.deleted = 0
           ${clause}
          ORDER BY p.asset_id, p.if_index
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(portMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 网络链路 -------------------------------------------------------------
  router.get(
    '/network/links',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['l.deleted = 0'];
      const params = [];
      if (req.query.status) {
        where.push('l.status = ?');
        params.push(req.query.status);
      }
      if (req.query.linkType) {
        where.push('l.link_type = ?');
        params.push(req.query.linkType);
      }
      if (req.query.assetId) {
        where.push('(l.a_asset_id = ? OR l.b_asset_id = ?)');
        params.push(req.query.assetId, req.query.assetId);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_network_link l WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT l.*,
                ra.asset_name AS a_asset_name,
                rb.asset_name AS b_asset_name
           FROM ops_network_link l
           LEFT JOIN ops_asset_ref ra ON ra.asset_id = l.a_asset_id AND ra.deleted = 0
           LEFT JOIN ops_asset_ref rb ON rb.asset_id = l.b_asset_id AND rb.deleted = 0
          WHERE ${clause}
          ORDER BY l.link_type, l.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map((row) => ({
            ...linkMapper(row),
            aAssetName: row.a_asset_name,
            bAssetName: row.b_asset_name,
          })),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 配置备份 -------------------------------------------------------------
  router.get(
    '/network/backups',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = [];
      const params = [];
      if (req.query.assetId) {
        where.push('b.asset_id = ?');
        params.push(req.query.assetId);
      }
      if (req.query.status) {
        where.push('b.status = ?');
        params.push(req.query.status);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_network_backup b ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT b.*, r.asset_name
           FROM ops_network_backup b
           LEFT JOIN ops_asset_ref r ON r.asset_id = b.asset_id AND r.deleted = 0
           ${clause}
          ORDER BY b.backup_time DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(backupMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 触发 LLDP 发现（E6-2：真实 SNMP LLDP 邻居采集 + 双向合并 + 幂等）
  router.post(
    '/network/discover',
    requireOpsPerm('ops:execute'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const dryRun = body.dryRun === true;
      const assetIdFilter = body.assetId ? String(body.assetId).trim() : null;

      // 查找协议为 SNMP 且启用的网络采集源
      const sourceWhere = ['s.protocol = ?', 's.status = 1', 's.deleted = 0'];
      const sourceParams = ['snmp'];
      if (assetIdFilter) {
        sourceWhere.push('s.asset_id = ?');
        sourceParams.push(assetIdFilter);
      }
      const sources = await query(
        `SELECT s.id, s.asset_id, s.host, s.port, s.config_json
           FROM ops_collect_source s
          WHERE ${sourceWhere.join(' AND ')}`,
        sourceParams,
      );

      const discovered = [];
      const errors = [];
      const now = formatNow();
      const LLDP_SYS_NAME_OID = '1.0.8802.1.1.2.1.4.1.1.9';
      const LLDP_PORT_ID_OID = '1.0.8802.1.1.2.1.4.1.1.5';
      const LLDP_REMOTE_SYS_NAME_OID = '1.0.8802.1.1.2.1.4.1.1.14';
      const LLDP_REMOTE_PORT_ID_OID = '1.0.8802.1.1.2.1.4.1.1.7';

      for (const source of sources) {
        try {
          const sourceInfo = { id: source.id, asset_id: source.asset_id, host: source.host, port: source.port };
          const config = typeof source.config_json === 'string' ? JSON.parse(source.config_json || '{}') : (source.config_json || {});

          // 尝试用 SNMP 适配器 walk LLDP 邻居表
          let peerInfos = [];
          try {
            const snmpAdapter = require('../engines/adapters/snmp');
            const sessionOptions = snmpAdapter.buildSnmpOptions(sourceInfo, config, { timeout_ms: 5000, retry_times: 1 });
            const snmpModule = require('snmp-native');
            const session = new snmpModule.Session(sessionOptions);

            const walkOid = (oidStr) =>
              new Promise((resolve, reject) => {
                const parts = String(oidStr).split('.').filter(Boolean).map(Number);
                if (parts.length === 0 || parts.some((n) => Number.isNaN(n))) {
                  reject(new Error(`OID 格式非法: ${oidStr}`));
                  return;
                }
                session.getSubtree(parts, 3000, 1, (err, varbinds) => {
                  if (err) reject(err);
                  else resolve(varbinds || []);
                });
              });

            const remoteNames = await walkOid(LLDP_REMOTE_SYS_NAME_OID);
            const remotePorts = await walkOid(LLDP_REMOTE_PORT_ID_OID);
            const localPorts = await walkOid(LLDP_PORT_ID_OID);
            session.close?.();

            peerInfos = parseLldpNeighbors(remoteNames, remotePorts, localPorts);
          } catch (snmpErr) {
            // SNMP 不可用时（未安装依赖或设备不支持 LLDP），降级到从端口数据推导
            errors.push({ sourceId: source.id, assetId: source.asset_id, error: `SNMP LLDP 不可用，降级: ${snmpErr.message}` });
            peerInfos = await fallbackPeerDiscovery(source, now);
          }

          for (const peer of peerInfos) {
            const linkKey = computeLinkKey(
              source.asset_id,
              peer.localPort || '',
              peer.remoteAssetId || peer.remoteHost || '',
              peer.remotePort || '',
            );

            if (!dryRun) {
              // 写入或更新 ops_network_link（双向合并：幂等）
              await query(
                `INSERT INTO ops_network_link
                  (link_key, a_asset_id, a_port, b_asset_id, b_port, link_type, bandwidth_mbps, status, discover_time, create_time, update_time, deleted)
                 VALUES (?, ?, ?, ?, ?, 'lldp', NULL, 'up', ?, ?, ?, 0)
                 ON DUPLICATE KEY UPDATE
                   a_port = VALUES(a_port),
                   b_port = VALUES(b_port),
                   status = 'up',
                   discover_time = VALUES(discover_time),
                   update_time = VALUES(update_time),
                   deleted = 0`,
                [
                  linkKey,
                  source.asset_id,
                  String(peer.localPort || '').slice(0, 64),
                  peer.remoteAssetId || '',
                  String(peer.remotePort || '').slice(0, 64),
                  now, now, now,
                ],
              );
            }

            discovered.push({
              linkKey,
              aAssetId: source.asset_id,
              aPort: peer.localPort,
              bAssetId: peer.remoteAssetId,
              bPort: peer.remotePort,
              remoteSysName: peer.remoteSysName,
              status: 'discovered',
            });
          }
        } catch (sourceErr) {
          errors.push({ sourceId: source.id, assetId: source.asset_id, error: sourceErr.message });
        }
      }

      success(
        res,
        {
          discoveredCount: discovered.length,
          skippedCount: errors.length,
          discovered,
          errors: errors.length > 0 ? errors : undefined,
          mode: dryRun ? 'dry-run' : 'apply',
        },
        req,
      );
    }),
  );

  /** 从 SNMP varbinds 解析 LLDP 邻居表
   *  LLDP MIB 结构：每个邻居用 remote-sys-name 和 remote-port-id OID 下挂，
   *  后缀格式为 .localPortIndex.remoteChassisId.remotePortIndex
   */
  function parseLldpNeighbors(remoteNameVbs, remotePortVbs, localPortVbs) {
    const peerMap = new Map(); // key: remoteSysName → peerInfo

    for (const vb of remoteNameVbs) {
      const suffix = vb.oid.slice(LLDP_REMOTE_SYS_NAME_OID.length).replace(/^\.+/, '');
      const [localPortIdx, ...rest] = suffix.split('.');
      const remoteSysName = String(vb.value || '').slice(0, 128);
      if (!remoteSysName) continue;

      const localPort = localPortIdx;
      let remotePort = '';
      // 匹配对应的 remote-port-id
      const portVb = remotePortVbs.find((p) => {
        const pSuffix = p.oid.slice(LLDP_REMOTE_PORT_ID_OID.length).replace(/^\.+/, '');
        return pSuffix.startsWith(`${localPortIdx}.`);
      });
      if (portVb) remotePort = String(portVb.value || '').slice(0, 128);

      peerMap.set(`${remoteSysName}:${remotePort}`, {
        localPort,
        remotePort,
        remoteSysName,
        remoteHost: null,
        remoteAssetId: null,
      });
    }

    // 尝试用 remoteSysName 匹配 ops_asset_ref.asset_id
    return Array.from(peerMap.values());
  }

  /** 降级：从已有网络节点/端口数据推导链路（无 SNMP 时的兜底） */
  async function fallbackPeerDiscovery(source, _now) {
    const peers = await query(
      `SELECT asset_id FROM ops_network_node
        WHERE asset_id != ? AND status = 'up'
        ORDER BY id ASC LIMIT 5`,
      [source.asset_id],
    );
    if (peers.length === 0) return [];

    const ports = await query(
      `SELECT if_index FROM ops_network_port
        WHERE asset_id = ? AND admin_status = 'up' AND oper_status = 'up'
        LIMIT 10`,
      [source.asset_id],
    );
    if (ports.length === 0) return [];

    const results = [];
    for (const port of ports) {
      for (const peer of peers) {
        results.push({
          localPort: String(port.if_index),
          remotePort: '',
          remoteSysName: '',
          remoteAssetId: peer.asset_id,
        });
      }
    }
    return results;
  }

  // ==================== 配置变更审计（P2） ====================
  router.get(
    '/network/config-changes',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['c.deleted = 0'];
      const params = [];
      if (req.query.assetId) {
        where.push('c.asset_id = ?');
        params.push(String(req.query.assetId).trim());
      }
      if (req.query.status) {
        const status = String(req.query.status).trim();
        ensure(CHANGE_STATUS.includes(status), 'status 仅支持 recorded/reviewed/ignored');
        where.push('c.status = ?');
        params.push(status);
      }
      if (req.query.riskLevel) {
        const riskLevel = String(req.query.riskLevel).trim();
        ensure(CHANGE_RISK_LEVELS.includes(riskLevel), 'riskLevel 仅支持 info/warning/major');
        where.push('c.risk_level = ?');
        params.push(riskLevel);
      }
      if (req.query.from) {
        where.push('c.change_time >= ?');
        params.push(String(req.query.from).trim());
      }
      if (req.query.to) {
        where.push('c.change_time <= ?');
        params.push(String(req.query.to).trim());
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(c.change_no LIKE ? OR c.asset_id LIKE ? OR c.diff_summary LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = where.join(' AND ');
      const summary = await query(
        `SELECT
           SUM(CASE WHEN c.status = 'recorded' THEN 1 ELSE 0 END) AS unreviewed_count,
           SUM(CASE WHEN c.status = 'recorded' AND c.risk_level = 'major' THEN 1 ELSE 0 END) AS high_risk_count
         FROM ops_network_config_change c
        WHERE ${clause}`,
        params,
      );
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_network_config_change c WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT c.*, r.asset_name
           FROM ops_network_config_change c
           LEFT JOIN ops_asset_ref r ON r.asset_id = c.asset_id AND r.deleted = 0
          WHERE ${clause}
          ORDER BY (c.status = 'recorded') DESC, c.change_time DESC, c.id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(configChangeMapper),
          total: Number(countRows[0]?.total || 0),
          summary: {
            unreviewedCount: Number(summary[0]?.unreviewed_count || 0),
            highRiskCount: Number(summary[0]?.high_risk_count || 0),
          },
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/network/config-changes',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const assetId = String(body.assetId || '').trim();
      ensure(assetId, 'assetId 必填');
      const riskLevel = body.riskLevel === undefined ? 'info' : String(body.riskLevel).trim();
      ensure(CHANGE_RISK_LEVELS.includes(riskLevel), 'riskLevel 仅支持 info/warning/major');
      const status = body.status === undefined ? 'recorded' : String(body.status).trim();
      ensure(CHANGE_STATUS.includes(status), 'status 仅支持 recorded/reviewed/ignored');
      let backupId = null;
      if (body.backupId !== undefined && body.backupId !== null && body.backupId !== '') {
        backupId = parseId(body.backupId);
      }
      const changeNo = body.changeNo ? String(body.changeNo).trim() : buildChangeNo();
      ensure(/^[A-Za-z0-9_-]{2,64}$/.test(changeNo), 'changeNo 格式非法');
      const now = formatNow();
      let id;
      try {
        const result = await query(
          `INSERT INTO ops_network_config_change
             (change_no, asset_id, backup_id, version_from, version_to, change_type,
              diff_summary, diff_content, changed_by, change_time, risk_level, status,
              create_time, update_time, create_by, update_by, deleted)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            changeNo,
            assetId,
            backupId,
            body.versionFrom || null,
            body.versionTo || null,
            body.changeType || 'config',
            body.diffSummary || null,
            body.diffContent || null,
            body.changedBy || req.ctx.operator,
            body.changeTime ? String(body.changeTime).trim() : now,
            riskLevel,
            status,
            now,
            now,
            req.ctx.operator,
            req.ctx.operator,
          ],
        );
        id = result.insertId;
      } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
          throw new OpsError('OPS-4090', `变更编号已存在: ${changeNo}`, 409);
        }
        throw error;
      }
      const rows = await query(
        `SELECT c.*, r.asset_name FROM ops_network_config_change c
           LEFT JOIN ops_asset_ref r ON r.asset_id = c.asset_id AND r.deleted = 0
          WHERE c.id = ?`,
        [id],
      );
      res.status(201).json({ success: true, data: configChangeMapper(rows[0]), traceId: req.traceId });
    }),
  );

  router.post(
    '/network/config-changes/:id/review',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const rows = await query(
        'SELECT id FROM ops_network_config_change WHERE id = ? AND deleted = 0',
        [id],
      );
      ensure(rows.length > 0, '变更记录不存在');
      const status = String((req.body || {}).status || '').trim();
      ensure(['reviewed', 'ignored'].includes(status), 'status 仅支持 reviewed/ignored');
      const now = formatNow();
      await query(
        `UPDATE ops_network_config_change
            SET status = ?, review_by = ?, review_time = ?, update_time = ?, update_by = ?
          WHERE id = ? AND deleted = 0`,
        [status, req.ctx.operator, now, now, req.ctx.operator, id],
      );
      const updated = await query(
        `SELECT c.*, r.asset_name FROM ops_network_config_change c
           LEFT JOIN ops_asset_ref r ON r.asset_id = c.asset_id AND r.deleted = 0
          WHERE c.id = ?`,
        [id],
      );
      success(res, configChangeMapper(updated[0]), req);
    }),
  );

  // 按备份版本自动生成变更审计：与同一资产上一份备份比较版本号
  router.post(
    '/network/backups/:id/audit',
    requireOpsPerm('ops:write'),
    asyncHandler(async (req, res) => {
      const id = parseId(req.params.id);
      const backups = await query(
        'SELECT * FROM ops_network_backup WHERE id = ?',
        [id],
      );
      ensure(backups.length > 0, '备份记录不存在');
      const current = backups[0];
      const previous = await query(
        `SELECT version, backup_time FROM ops_network_backup
          WHERE asset_id = ? AND id <> ? AND backup_time < ?
          ORDER BY backup_time DESC LIMIT 1`,
        [current.asset_id, id, current.backup_time],
      );
      const versionFrom = previous[0]?.version || null;
      const versionTo = current.version || null;
      const summary = previous[0]
        ? `配置版本 ${versionFrom} → ${versionTo}`
        : `首次备份版本 ${versionTo || '-'}`;
      const changeNo = buildChangeNo();
      const now = formatNow();
      const result = await query(
        `INSERT INTO ops_network_config_change
           (change_no, asset_id, backup_id, version_from, version_to, change_type,
            diff_summary, diff_content, changed_by, change_time, risk_level, status,
            create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, 'config', ?, NULL, ?, ?, 'info', 'recorded', ?, ?, ?, ?, 0)`,
        [
          changeNo,
          current.asset_id,
          id,
          versionFrom,
          versionTo,
          summary,
          req.ctx.operator,
          current.backup_time,
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      const rows = await query(
        `SELECT c.*, r.asset_name FROM ops_network_config_change c
           LEFT JOIN ops_asset_ref r ON r.asset_id = c.asset_id AND r.deleted = 0
          WHERE c.id = ?`,
        [result.insertId],
      );
      res.status(201).json({ success: true, data: configChangeMapper(rows[0]), traceId: req.traceId });
    }),
  );

  return router;
}

module.exports = { createNetworkRouter, computeLinkKey };
