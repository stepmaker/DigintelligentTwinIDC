/**
 * S2 元数据外部导入路由
 *
 * 覆盖：
 *   - 导入模板清单与 CSV 下载
 *   - CSV 上传预检（写导入记录与行级错误，不写资产）
 *   - 执行导入、导入历史、错误明细与错误报告下载
 */
const express = require('express');
const { query } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const {
  getTemplate,
  listTemplates,
  buildTemplateCsv,
  precheckImport,
  runImport,
  getImportTask,
  mapImportError,
} = require('../engines/importer');

function paging(req) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 10));
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function parseId(value) {
  if (!/^\d+$/.test(String(value))) throw new AppError('DG-4001', 'id 非法', 400);
  return Number(value);
}

function escapeCsv(value) {
  let text = value === undefined || value === null ? '' : String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function createImportRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));

  const write = requirePerm('governance:write');
  const execute = requirePerm('governance:execute');
  const exportPerm = requirePerm('governance:export');
  const rawCsv = express.raw({
    type: ['text/csv', 'text/plain', 'application/octet-stream'],
    limit: '16mb',
  });

  router.get(
    '/import-templates',
    asyncHandler(async (req, res) => {
      success(res, { list: listTemplates() }, req);
    }),
  );

  router.get(
    '/import-templates/:entityCode/download',
    asyncHandler(async (req, res) => {
      const template = getTemplate(req.params.entityCode);
      const csv = buildTemplateCsv(template.entityCode);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${template.entityCode}-template.csv"`,
      );
      res.send(csv);
    }),
  );

  router.post(
    '/imports',
    write,
    rawCsv,
    asyncHandler(async (req, res) => {
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const result = await precheckImport({
        entityCode: req.query.entityCode,
        importMode: req.query.importMode || 'upsert',
        fileName: req.query.fileName,
        buffer,
        operator: req.ctx.operator,
        force: String(req.query.force) === 'true',
        sourceId: req.query.sourceId,
      });
      success(res, { ...result.task, errors: result.errors }, req);
    }),
  );

  router.get(
    '/imports',
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req);
      const where = ['deleted = 0'];
      const params = [];
      if (req.query.entityCode) {
        where.push('entity_code = ?');
        params.push(String(req.query.entityCode));
      }
      if (req.query.runStatus) {
        where.push('run_status = ?');
        params.push(String(req.query.runStatus));
      }
      if (req.query.sourceId) {
        where.push('source_id = ?');
        params.push(Number(req.query.sourceId));
      }
      if (req.query.keyword) {
        where.push('(import_code LIKE ? OR file_name LIKE ?)');
        const keyword = `%${String(req.query.keyword)}%`;
        params.push(keyword, keyword);
      }
      const clause = where.join(' AND ');
      const countRows = await query(
        `SELECT COUNT(*) AS total FROM dg_import_task WHERE ${clause}`,
        params,
      );
      const rows = await query(
        `SELECT id, import_code, entity_code, source_id, import_mode, file_name, file_size,
                template_version, total_count, valid_count, invalid_count, insert_count,
                update_count, skip_count, run_status, error_summary, operator,
                start_time, end_time, create_time, update_time
           FROM dg_import_task
          WHERE ${clause}
          ORDER BY id DESC
          LIMIT ? OFFSET ?`,
        [...params, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map((row) => ({
            id: row.id,
            importCode: row.import_code,
            entityCode: row.entity_code,
            sourceId: row.source_id,
            importMode: row.import_mode,
            fileName: row.file_name,
            fileSize: row.file_size,
            templateVersion: row.template_version,
            totalCount: row.total_count,
            validCount: row.valid_count,
            invalidCount: row.invalid_count,
            insertCount: row.insert_count,
            updateCount: row.update_count,
            skipCount: row.skip_count,
            runStatus: row.run_status,
            errorSummary: row.error_summary,
            operator: row.operator,
            startTime: row.start_time,
            endTime: row.end_time,
            createTime: row.create_time,
            updateTime: row.update_time,
          })),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.get(
    '/imports/:id',
    asyncHandler(async (req, res) => {
      const task = await getImportTask(parseId(req.params.id));
      if (!task) throw new AppError('DG-4003', '导入批次不存在', 404);
      success(res, task, req);
    }),
  );

  router.get(
    '/imports/:id/errors',
    asyncHandler(async (req, res) => {
      const importId = parseId(req.params.id);
      const { page, pageSize, offset } = paging(req);
      const countRows = await query(
        'SELECT COUNT(*) AS total FROM dg_import_error WHERE import_id = ?',
        [importId],
      );
      const rows = await query(
        `SELECT id, import_id, row_no, field_name, cell_value, error_code, error_message
           FROM dg_import_error
          WHERE import_id = ?
          ORDER BY row_no ASC, id ASC
          LIMIT ? OFFSET ?`,
        [importId, pageSize, offset],
      );
      success(
        res,
        {
          list: rows.map(mapImportError),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/imports/:id/run',
    execute,
    asyncHandler(async (req, res) => {
      const task = await runImport(parseId(req.params.id), req.ctx.operator);
      success(res, task, req);
    }),
  );

  router.get(
    '/imports/:id/error-report',
    exportPerm,
    asyncHandler(async (req, res) => {
      const importId = parseId(req.params.id);
      const taskRows = await query(
        'SELECT import_code FROM dg_import_task WHERE id = ? AND deleted = 0',
        [importId],
      );
      if (!taskRows[0]) throw new AppError('DG-4003', '导入批次不存在', 404);
      const rows = await query(
        `SELECT row_no, field_name, cell_value, error_code, error_message
           FROM dg_import_error
          WHERE import_id = ?
          ORDER BY row_no ASC, id ASC`,
        [importId],
      );
      const lines = [
        ['row_no', 'field_name', 'cell_value', 'error_code', 'error_message'],
        ...rows.map((row) => [
          row.row_no,
          row.field_name,
          row.cell_value,
          row.error_code,
          row.error_message,
        ]),
      ];
      const csv = `\uFEFF${lines.map((line) => line.map(escapeCsv).join(',')).join('\r\n')}\r\n`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="import-errors-${taskRows[0].import_code}.csv"`,
      );
      res.send(csv);
    }),
  );

  return router;
}

module.exports = { createImportRouter };
