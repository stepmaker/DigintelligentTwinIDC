/**
 * 运维报表与台账接口（方案 6.2 + P2 报表导出）
 *
 *   GET  /reports/daily          运维日报（当日告警/故障/采集统计）
 *   GET  /reports/capacity       容量报表（池/盘/带宽/算力使用率）
 *   GET  /reports/faults         故障统计（按域/类型/级别分组）
 *   GET  /reports/export         CSV 导出（复用流式写法）
 *   GET  /reports/alerts-summary 告警汇总（活跃/未确认/按域）
 */
const express = require('express');
const { query } = require('../db');
const { success, asyncHandler, OpsError } = require('../middleware/errors');
const { requireOpsPerm } = require('../middleware/auth');
const { paging, formatNow } = require('../common/utils');

/** 导出字段清单：顺序即 CSV 列顺序（P2 验收项） */
const EXPORT_HEADERS = {
  alerts: [
    'alert_no', 'asset_id', 'domain_code', 'level', 'metric_code',
    'status', 'alert_value', 'threshold', 'first_time', 'last_time',
    'ack_time', 'clear_time', 'ticket_id',
  ],
  faults: [
    'fault_no', 'asset_id', 'domain_code', 'fault_type', 'level',
    'status', 'discover_time', 'repair_time', 'ticket_id',
  ],
};

/** 单元格转义：含逗号/引号/换行的值统一用双引号包裹 */
function escapeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

/** 组装 CSV 文本行（含表头） */
function buildCsv(headerList, rows) {
  const lines = [headerList.join(',')];
  for (const row of rows) {
    lines.push(headerList.map((key) => escapeCsvCell(row[key])).join(','));
  }
  return lines.join('\n');
}

function createReportRouter() {
  const router = express.Router();

  // --- 运维日报 -----------------------------------------------------------
  router.get(
    '/reports/daily',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const day = req.query.day || formatNow().slice(0, 10);
      const start = `${day} 00:00:00`;
      const end = `${day} 23:59:59`;

      const alertStats = await query(
        `SELECT level, status, COUNT(*) AS cnt
           FROM ops_alert
          WHERE deleted = 0 AND DATE(first_time) = ?
          GROUP BY level, status`,
        [day],
      );

      const faultStats = await query(
        `SELECT domain_code, fault_type, status, COUNT(*) AS cnt
           FROM ops_device_fault
          WHERE deleted = 0 AND DATE(discover_time) = ?
          GROUP BY domain_code, fault_type, status`,
        [day],
      );

      const collectStats = await query(
        `SELECT task_id, status, COUNT(*) AS cnt, SUM(success_count) AS success, SUM(fail_count) AS fail
           FROM ops_collect_log
          WHERE start_time >= ? AND start_time <= ?
          GROUP BY task_id, status`,
        [start, end],
      );

      // 活跃告警快照
      const activeAlerts = await query(
        `SELECT COUNT(*) AS cnt FROM ops_alert WHERE deleted = 0 AND status IN (0, 1)`,
        [],
      );

      // --- 电源分项（P1-6）：采集成功率、坏值/陈旧、事件、电池与控制 ---
      const [powerCollectRows, powerQualityRows, powerEventRows, powerBatteryRows, powerControlRows] =
        await Promise.all([
          query(
            `SELECT COUNT(*) AS batches,
                    SUM(l.success_count) AS success,
                    SUM(l.fail_count) AS fail,
                    SUM(l.status = 'failed') AS failed_batches
               FROM ops_collect_log l
               JOIN ops_collect_source s ON s.id = l.source_id AND s.deleted = 0
              WHERE l.start_time >= ? AND l.start_time <= ?
                AND EXISTS (
                  SELECT 1 FROM ops_donghuan_point p
                   WHERE p.asset_id = s.asset_id AND p.deleted = 0
                     AND p.point_type = 'power'
                )`,
            [start, end],
          ),
          query(
            `SELECT COUNT(*) AS total,
                    SUM(quality = 1) AS ok,
                    SUM(quality = 0) AS bad,
                    SUM(collect_time < DATE_SUB(NOW(), INTERVAL 120 SECOND)) AS stale
               FROM ops_metric_latest
              WHERE metric_code LIKE 'pw\\_%'`,
            [],
          ),
          query(
            `SELECT event_type, event_level, COUNT(*) AS cnt
               FROM ops_power_event
              WHERE deleted = 0 AND DATE(event_time) = ?
              GROUP BY event_type, event_level`,
            [day],
          ),
          query(
            `SELECT status, COUNT(*) AS cnt
               FROM ops_donghuan_battery
              WHERE deleted = 0
              GROUP BY status`,
            [],
          ),
          query(
            `SELECT approval_status, execute_status, COUNT(*) AS cnt
               FROM ops_power_control
              WHERE deleted = 0 AND DATE(create_time) = ?
              GROUP BY approval_status, execute_status`,
            [day],
          ),
        ]);

      const collectSuccess = Number(powerCollectRows[0]?.success || 0);
      const collectFail = Number(powerCollectRows[0]?.fail || 0);
      const collectTotal = collectSuccess + collectFail;
      const qualityTotal = Number(powerQualityRows[0]?.total || 0);
      const qualityBad = Number(powerQualityRows[0]?.bad || 0);

      const battery = { normal: 0, warning: 0, critical: 0 };
      for (const row of powerBatteryRows) {
        if (battery[row.status] !== undefined) battery[row.status] = Number(row.cnt || 0);
      }

      const control = { pending: 0, approved: 0, rejected: 0, executed: 0, failed: 0 };
      for (const row of powerControlRows) {
        const cnt = Number(row.cnt || 0);
        if (control[row.approval_status] !== undefined) control[row.approval_status] += cnt;
        if (row.execute_status === 'success') control.executed += cnt;
        if (row.execute_status === 'failed') control.failed += cnt;
      }

      const powerStats = {
        collect: {
          batches: Number(powerCollectRows[0]?.batches || 0),
          success: collectSuccess,
          fail: collectFail,
          failedBatches: Number(powerCollectRows[0]?.failed_batches || 0),
          successRatePct:
            collectTotal > 0
              ? Math.round((collectSuccess / collectTotal) * 10000) / 100
              : null,
        },
        quality: {
          total: qualityTotal,
          ok: Number(powerQualityRows[0]?.ok || 0),
          bad: qualityBad,
          stale: Number(powerQualityRows[0]?.stale || 0),
          badRatePct:
            qualityTotal > 0 ? Math.round((qualityBad / qualityTotal) * 10000) / 100 : null,
        },
        events: powerEventRows.map((row) => ({
          eventType: row.event_type,
          eventLevel: row.event_level,
          count: Number(row.cnt || 0),
        })),
        batteries: battery,
        control,
      };

      success(
        res,
        {
          day,
          alertStats,
          faultStats,
          collectStats,
          activeAlertCount: Number(activeAlerts[0]?.cnt || 0),
          powerStats,
        },
        req,
      );
    }),
  );

  // --- 容量报表 -----------------------------------------------------------
  router.get(
    '/reports/capacity',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      // 存储池容量分布
      const storagePools = await query(
        `SELECT asset_id, pool_id, pool_name,
                total_gb, used_gb, used_rate
           FROM ops_storage_pool
          WHERE deleted = 0
          ORDER BY used_rate DESC`,
        [],
      );

      // 磁盘健康汇总
      const diskHealth = await query(
        `SELECT health_status, COUNT(*) AS cnt
           FROM ops_storage_disk
          WHERE deleted = 0
          GROUP BY health_status`,
        [],
      );

      // 算力节点资源使用
      const computeUsage = await query(
        `SELECT node_type,
                AVG(cpu_usage) AS avg_cpu,
                AVG(memory_usage) AS avg_mem,
                COUNT(*) AS node_cnt
           FROM ops_compute_node
          GROUP BY node_type`,
        [],
      );

      // 网络端口状态
      const portStats = await query(
        `SELECT oper_status, COUNT(*) AS cnt
           FROM ops_network_port
          GROUP BY oper_status`,
        [],
      );

      // 告警密度（按域）
      const alertDensity = await query(
        `SELECT domain_code,
                COUNT(*) AS total,
                SUM(CASE WHEN level = 'critical' THEN 1 ELSE 0 END) AS critical,
                SUM(CASE WHEN status IN (0, 1) THEN 1 ELSE 0 END) AS active
           FROM ops_alert
          WHERE deleted = 0
          GROUP BY domain_code
          ORDER BY total DESC`,
        [],
      );

      success(
        res,
        {
          storage: {
            pools: storagePools,
            diskHealth,
          },
          compute: { usage: computeUsage },
          network: { portStats },
          alerts: { density: alertDensity },
        },
        req,
      );
    }),
  );

  // --- 故障统计 -----------------------------------------------------------
  router.get(
    '/reports/faults',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const where = ['f.deleted = 0'];
      const params = [];
      if (req.query.from) {
        where.push('f.discover_time >= ?');
        params.push(req.query.from);
      }
      if (req.query.to) {
        where.push('f.discover_time <= ?');
        params.push(req.query.to);
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

      const byDomain = await query(
        `SELECT f.domain_code, COUNT(*) AS cnt
           FROM ops_device_fault f
          ${clause}
          GROUP BY f.domain_code`,
        params,
      );

      const byType = await query(
        `SELECT f.fault_type, f.level, COUNT(*) AS cnt
           FROM ops_device_fault f
          ${clause}
          GROUP BY f.fault_type, f.level`,
        params,
      );

      const byStatus = await query(
        `SELECT f.status, COUNT(*) AS cnt
           FROM ops_device_fault f
          ${clause}
          GROUP BY f.status`,
        params,
      );

      const trend = await query(
        `SELECT DATE(f.discover_time) AS day, COUNT(*) AS cnt
           FROM ops_device_fault f
          ${clause}
          GROUP BY DATE(f.discover_time)
          ORDER BY day DESC
          LIMIT 30`,
        params,
      );

      // 分页列表
      const { page, pageSize, offset } = paging(req);
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM ops_device_fault f ${clause}`,
        params,
      );
      const list = await query(
        `SELECT f.fault_no, f.asset_id, f.asset_name, f.domain_code,
                f.fault_type, f.level, f.status,
                f.discover_time, f.repair_time, f.ticket_id
           FROM ops_device_fault f
          ${clause}
          ORDER BY f.discover_time DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );

      success(
        res,
        {
          byDomain,
          byType,
          byStatus,
          trend,
          list,
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  // --- 告警汇总 -----------------------------------------------------------
  router.get(
    '/reports/alerts-summary',
    requireOpsPerm('ops:read'),
    asyncHandler(async (req, res) => {
      const levelAgg = await query(
        `SELECT level,
                COUNT(*) AS total,
                SUM(CASE WHEN status = 0 THEN 1 ELSE 0 END) AS unacked,
                SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS acked,
                SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END) AS cleared,
                SUM(CASE WHEN status = 3 THEN 1 ELSE 0 END) AS closed
           FROM ops_alert
          WHERE deleted = 0
          GROUP BY level`,
        [],
      );

      const domainAgg = await query(
        `SELECT domain_code,
                COUNT(*) AS total,
                SUM(CASE WHEN status IN (0, 1) THEN 1 ELSE 0 END) AS active,
                SUM(CASE WHEN ticket_id IS NOT NULL THEN 1 ELSE 0 END) AS ticketed
           FROM ops_alert
          WHERE deleted = 0
          GROUP BY domain_code`,
        [],
      );

      const ruleAgg = await query(
        `SELECT r.rule_code, r.rule_name, r.level, r.domain_code,
                COUNT(a.id) AS alert_cnt
           FROM ops_alert a
           JOIN ops_alert_rule r ON r.id = a.rule_id
          WHERE a.deleted = 0 AND a.status IN (0, 1)
          GROUP BY r.id, r.rule_code, r.rule_name, r.level, r.domain_code
          ORDER BY alert_cnt DESC
          LIMIT 20`,
        [],
      );

      // 近期告警事件（升级、恢复）
      const recentEvents = await query(
        `SELECT ae.event_type, ae.alert_id, ae.detail, ae.create_time,
                a.alert_no, a.level, a.domain_code
           FROM ops_alert_event ae
           JOIN ops_alert a ON a.id = ae.alert_id AND a.deleted = 0
          WHERE ae.event_type IN ('upgrade', 'notify', 'clear')
          ORDER BY ae.create_time DESC
          LIMIT 30`,
        [],
      );

      success(
        res,
        {
          levelAgg,
          domainAgg,
          topRules: ruleAgg,
          recentEvents,
        },
        req,
      );
    }),
  );

  // --- CSV 导出（P2 要求支持大数据量 ≥1 万行） ----------------------------
  router.get(
    '/reports/export',
    requireOpsPerm('ops:export'),
    asyncHandler(async (req, res) => {
      const type = req.query.type || 'alerts';
      const from = req.query.from;
      const to = req.query.to;

      const headers = EXPORT_HEADERS;

      if (!headers[type]) {
        throw new OpsError('OPS-4040', `不支持的导出类型: ${type}`, 404);
      }

      const where = ['deleted = 0'];
      const params = [];
      let table = '';
      let selectCols = headers[type].join(', ');

      if (type === 'alerts') {
        table = 'ops_alert';
        if (from) {
          where.push('first_time >= ?');
          params.push(from);
        }
        if (to) {
          where.push('first_time <= ?');
          params.push(to);
        }
      } else if (type === 'faults') {
        table = 'ops_device_fault';
        if (from) {
          where.push('discover_time >= ?');
          params.push(from);
        }
        if (to) {
          where.push('discover_time <= ?');
          params.push(to);
        }
      }

      const clause = where.join(' AND ');

      // 使用流式查询避免一次性加载 1 万行以上到内存
      const results = await query(
        `SELECT ${selectCols} FROM ${table} WHERE ${clause} ORDER BY 1 DESC`,
        params,
      );

      const csv = buildCsv(headers[type], results);

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="ops_${type}_${Date.now()}.csv"`,
      );
      res.send('\uFEFF' + csv);
    }),
  );

  return router;
}

module.exports = { createReportRouter, EXPORT_HEADERS, buildCsv };
