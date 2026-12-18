/**
 * T4 技术治理 CSV 导出（方案 §10.5）
 *
 *   GET /export?type=assets|vulnerabilities|changes
 *
 * 口径：
 *   - UTF-8 BOM，Excel/WPS 中文不乱码；
 *   - 逗号、引号、换行统一转义；以 = + - @ 开头的单元格加前缀，避免公式注入；
 *   - 单次导出上限 config.export.maxRows（默认 20000），命中上限时返回截断标记。
 */
const express = require('express');
const { query } = require('../db');
const { getTechConfig } = require('../config');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const { formatNow } = require('../../ops/common/utils');

const BOM = '\uFEFF';
const LINE_END = '\r\n';
const EXPORT_TYPES = ['assets', 'vulnerabilities', 'changes'];

const DATASETS = {
  assets: {
    filename: 'tech-assets',
    headers: [
      '资产编码', '资产名称', '分类', '提供者', '许可证', '当前版本',
      '关键度', '生命周期', '负责人', '部门', '更新时间',
    ],
    columns: [
      'asset_code', 'asset_name', 'category', 'provider_type', 'license_code', 'current_version',
      'criticality', 'lifecycle_status', 'owner', 'department', 'update_time',
    ],
    sql: `SELECT a.asset_code, a.asset_name, a.category, a.provider_type, a.license_code,
                 a.current_version, a.criticality, a.lifecycle_status, a.owner, a.department,
                 a.update_time
            FROM tech_asset a
           WHERE a.deleted = 0
           ORDER BY a.id DESC
           LIMIT ?`,
  },
  vulnerabilities: {
    filename: 'tech-vulnerabilities',
    headers: [
      'CVE', '严重级别', '状态', '资产编码', '组件', '组件版本',
      '修复版本', '到期日', '工单号', '创建时间',
    ],
    columns: [
      'cve_id', 'severity', 'status', 'asset_code', 'component', 'component_version',
      'fixed_version', 'due_date', 'ticket_id', 'create_time',
    ],
    sql: `SELECT v.cve_id, v.severity, v.status, a.asset_code, v.component, v.component_version,
                 v.fixed_version, v.due_date, v.ticket_id, v.create_time
            FROM tech_vulnerability v
            LEFT JOIN tech_asset a ON a.id = v.asset_id
           WHERE v.deleted = 0
           ORDER BY v.id DESC
           LIMIT ?`,
  },
  changes: {
    filename: 'tech-changes',
    headers: [
      '变更单号', '资产编码', '环境', '类型', '原版本', '目标版本',
      '风险等级', '审批状态', 'iTop 工单', '执行状态', '执行时间', '创建人', '创建时间',
    ],
    columns: [
      'change_no', 'asset_code', 'environment', 'change_type', 'from_version', 'to_version',
      'risk_level', 'approval_status', 'itop_ticket_id', 'execute_status', 'executed_at',
      'create_by', 'create_time',
    ],
    sql: `SELECT c.change_no, a.asset_code, c.environment, c.change_type, c.from_version,
                 c.to_version, c.risk_level, c.approval_status, c.itop_ticket_id,
                 c.execute_status, c.executed_at, c.create_by, c.create_time
            FROM tech_change c
            LEFT JOIN tech_asset a ON a.id = c.asset_id
           WHERE c.deleted = 0
           ORDER BY c.id DESC
           LIMIT ?`,
  },
};

/** 单元格转义：引号包裹 + 双引号转义 + 公式注入前缀 */
function csvEscape(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function buildCsv(headers, columns, rows) {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) {
    lines.push(columns.map((column) => csvEscape(row[column])).join(','));
  }
  return `${BOM}${lines.join(LINE_END)}${LINE_END}`;
}

function createExportRouter() {
  const router = express.Router();
  const maxRows = getTechConfig().export?.maxRows || 20000;

  router.get(
    '/export',
    requireOpsPerm('tech:export'),
    asyncHandler(async (req, res) => {
      const type = String(req.query.type || 'assets');
      if (!EXPORT_TYPES.includes(type)) {
        throw new OpsError('OPS-4001', `type 取值非法，允许：${EXPORT_TYPES.join('/')}`, 400);
      }
      const dataset = DATASETS[type];
      const rows = await query(dataset.sql, [maxRows]);
      const csv = buildCsv(dataset.headers, dataset.columns, rows);
      const stamp = formatNow().slice(0, 10).replace(/-/g, '');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${dataset.filename}-${stamp}.csv"`);
      res.setHeader('X-Export-Rows', String(rows.length));
      res.setHeader('X-Export-Max-Rows', String(maxRows));
      res.setHeader('X-Export-Truncated', rows.length >= maxRows ? 'true' : 'false');
      res.send(csv);
    }),
  );

  // 供调试与自检读取导出元信息（不返回数据本体）
  router.get(
    '/export/meta',
    requireOpsPerm('tech:read'),
    asyncHandler(async (req, res) => {
      success(
        res,
        {
          types: EXPORT_TYPES.map((type) => ({
            type,
            filename: DATASETS[type].filename,
            headerCount: DATASETS[type].headers.length,
          })),
          maxRows,
          bom: true,
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = { createExportRouter, csvEscape, buildCsv, DATASETS, EXPORT_TYPES, BOM };
