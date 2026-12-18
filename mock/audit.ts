import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_AUDIT_LOGS } from '../src/services/admin/constants';
import type { AuditLog } from '../src/services/admin/types';

/**
 * 审计日志真实后端存储（Node 侧持久化）
 *
 * - 数据落盘为 JSON 文件，默认 ./data/audit-logs.json
 * - 可通过 AUDIT_DATA_DIR / AUDIT_LOG_FILE 指定目录或文件
 * - 仅追加，不提供删除接口
 */

const DATA_DIR = process.env.AUDIT_DATA_DIR || path.join(process.cwd(), 'data');
const LOG_FILE =
  process.env.AUDIT_LOG_FILE || path.join(DATA_DIR, 'audit-logs.json');
let cache: AuditLog[] | null = null;

function ensureDir(): void {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
}

function persist(logs: AuditLog[]): void {
  ensureDir();
  const tmp = `${LOG_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(logs, null, 2), 'utf8');
  fs.renameSync(tmp, LOG_FILE);
}

function load(): AuditLog[] {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(LOG_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    cache = Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    // 首次启动：落盘一份演示日志，之后完全以文件为准
    cache = [...DEFAULT_AUDIT_LOGS];
    try {
      persist(cache);
    } catch (writeError) {
      console.error('[audit] 初始化审计日志文件失败:', writeError);
    }
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[audit] 审计日志文件读取失败，已重置:', error);
    }
  }
  return cache;
}

function sortDesc(logs: AuditLog[]): AuditLog[] {
  return [...logs].sort(
    (a, b) => new Date(b.time).getTime() - new Date(a.time).getTime(),
  );
}

/** 读取全部审计日志（内存缓存，与落盘文件保持一致） */
export function getAuditLogs(): AuditLog[] {
  return [...load()];
}

/**
 * 供其他 mock 模块（如 CI 同步 webhook）追加审计日志。
 * 统一走同一份缓存与落盘逻辑，避免直接写文件造成缓存不一致或覆盖丢失。
 */
export function appendAuditRecord(input: {
  action: string;
  targetType: string;
  targetId: string;
  detail: string;
  operator?: string;
  before?: string;
  after?: string;
  time?: string;
}): AuditLog {
  const log: AuditLog = {
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    time: input.time || new Date().toISOString(),
    operator: input.operator || 'system',
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    detail: input.detail,
    before: input.before,
    after: input.after,
  };
  cache = [log, ...load()];
  persist(cache);
  return log;
}

function matches(log: AuditLog, keyword?: string): boolean {
  if (!keyword) return true;
  const text = `${log.operator}${log.targetId}${log.detail}`.toLowerCase();
  return text.includes(keyword.toLowerCase());
}

export default {
  'GET /api/admin/audit-logs': (_req: Request, res: Response) => {
    const { start, end, action, workOrderId, operator, keyword, limit } =
      _req.query as Record<string, string | undefined>;
    let logs = sortDesc(load());
    if (start) {
      const startMs = new Date(`${start}T00:00:00`).getTime();
      logs = logs.filter((log) => new Date(log.time).getTime() >= startMs);
    }
    if (end) {
      const endMs = new Date(`${end}T23:59:59`).getTime();
      logs = logs.filter((log) => new Date(log.time).getTime() <= endMs);
    }
    if (action) logs = logs.filter((log) => log.action === action);
    if (workOrderId) {
      const value = workOrderId.toLowerCase();
      logs = logs.filter(
        (log) =>
          log.targetType === 'workorder' &&
          log.targetId.toLowerCase().includes(value),
      );
    }
    if (operator) {
      const value = operator.toLowerCase();
      logs = logs.filter((log) => log.operator.toLowerCase().includes(value));
    }
    if (keyword) logs = logs.filter((log) => matches(log, keyword));
    if (limit) {
      const size = Number(limit);
      if (Number.isFinite(size) && size > 0) logs = logs.slice(0, size);
    }
    res.json({ success: true, data: logs });
  },

  'POST /api/admin/audit-logs': (req: Request, res: Response) => {
    const body = req.body || {};
    if (!body.action || !body.targetType || !body.targetId || !body.detail) {
      res.status(400).json({
        success: false,
        errorMessage: 'action / targetType / targetId / detail 为必填字段',
      });
      return;
    }

    let created: AuditLog;
    try {
      created = appendAuditRecord({
        action: String(body.action),
        targetType: String(body.targetType),
        targetId: String(body.targetId),
        detail: String(body.detail),
        operator: body.operator !== undefined ? String(body.operator) : undefined,
        before: body.before !== undefined ? String(body.before) : undefined,
        after: body.after !== undefined ? String(body.after) : undefined,
        time: body.time,
      });
    } catch (error) {
      console.error('[audit] 审计日志写入失败:', error);
      res.status(500).json({
        success: false,
        errorMessage: '审计日志写入失败',
      });
      return;
    }
    res.json({ success: true, data: created });
  },
};
