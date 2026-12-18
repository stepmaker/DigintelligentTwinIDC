import type { Request, Response } from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SyncLog } from '../src/services/admin/types';
import { appendAuditRecord } from './audit';

/**
 * CI 同步接口（真实执行 scripts/sync-itop-ci.js）
 *
 * - 日志落盘 ./data/sync-ci-logs.json（可用 SYNC_LOG_FILE 覆盖）
 * - 同步状态读取 ./data/sync-ci-state.json（由同步脚本写入）
 * - 触发同步时以子进程执行脚本，解析 --json 输出并记录日志 + 审计
 */

const ROOT = process.cwd();
const SYNC_SCRIPT = path.join(ROOT, 'scripts', 'sync-itop-ci.js');
const DATA_DIR = process.env.AUDIT_DATA_DIR || path.join(ROOT, 'data');
const LOG_FILE =
  process.env.SYNC_LOG_FILE || path.join(DATA_DIR, 'sync-ci-logs.json');
const STATE_FILE =
  process.env.SYNC_STATE_FILE || path.join(DATA_DIR, 'sync-ci-state.json');
const MAX_LOGS = 50;
const RUN_TIMEOUT_MS = Number(process.env.SYNC_TIMEOUT_MS || 180000);

/** 同一时刻仅允许一个同步任务 */
let running = false;

interface SyncState {
  lastSyncAt: string | null;
  syncedIds: string[];
}

interface ScriptResult {
  ok?: boolean;
  mode?: string;
  source?: string;
  startedAt?: string;
  finishedAt?: string;
  created?: number;
  updated?: number;
  skipped?: number;
  failed?: number;
  failures?: string[];
  error?: string;
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function loadLogs(): SyncLog[] {
  const logs = readJson<SyncLog[]>(LOG_FILE, []);
  if (!Array.isArray(logs)) return [];
  return [...logs].sort(
    (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime(),
  );
}

function loadState(): SyncState {
  const state = readJson<Partial<SyncState>>(STATE_FILE, {});
  return {
    lastSyncAt: state.lastSyncAt ?? null,
    syncedIds: Array.isArray(state.syncedIds) ? state.syncedIds : [],
  };
}

function appendLog(log: SyncLog): void {
  writeJson(LOG_FILE, [log, ...loadLogs()].slice(0, MAX_LOGS));
}

/** 执行同步脚本，返回其 --json 输出的结果 */
function runSyncScript(mode: SyncLog['mode']): Promise<ScriptResult> {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(SYNC_SCRIPT)) {
      reject(new Error(`同步脚本不存在：${SYNC_SCRIPT}`));
      return;
    }

    const child = spawn(process.execPath, [SYNC_SCRIPT, `--mode=${mode}`, '--json'], {
      cwd: ROOT,
      env: {
        ...process.env,
        // 生产环境下 mock 数据不可用时，脚本回退到本服务的 API
        CI_API_BASE_URL:
          process.env.CI_API_BASE_URL ||
          `http://127.0.0.1:${process.env.PORT || 8000}`,
      },
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`同步执行超时（>${Math.round(RUN_TIMEOUT_MS / 1000)}s）`));
    }, RUN_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-8000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const lastLine = stdout.trim().split(/\r?\n/).filter(Boolean).pop();
      let parsed: ScriptResult | null = null;
      try {
        parsed = lastLine ? (JSON.parse(lastLine) as ScriptResult) : null;
      } catch {
        parsed = null;
      }
      if (!parsed) {
        reject(
          new Error(
            `同步脚本未返回结果（exit=${code}）：${stderr.slice(-500) || stdout.slice(-500) || '无输出'}`,
          ),
        );
        return;
      }
      resolve(parsed);
    });
  });
}

function buildLog(
  mode: SyncLog['mode'],
  result: ScriptResult,
  fallbackStartedAt: string,
): SyncLog {
  const created = Number(result.created || 0);
  const updated = Number(result.updated || 0);
  const failed = Number(result.failed || 0);
  const succeeded = created + updated > 0;
  const status: SyncLog['status'] = result.ok
    ? 'success'
    : succeeded
      ? 'partial'
      : 'failed';
  const failureHint = result.failures?.[0];
  const label = mode === 'full' ? '全量同步' : '增量同步';

  return {
    id: `sync-${Date.now()}`,
    startedAt: result.startedAt || fallbackStartedAt,
    finishedAt: result.finishedAt || new Date().toISOString(),
    mode,
    created,
    updated,
    failed,
    status,
    message: result.ok
      ? `${label}完成（新增 ${created} / 更新 ${updated} / 跳过 ${Number(result.skipped || 0)}）`
      : `${label}存在 ${failed} 条失败${failureHint ? `：${failureHint}` : ''}`,
  };
}

export default {
  // 同步日志（按开始时间倒序）
  'GET /api/sync/ci/logs': (_req: Request, res: Response) => {
    res.json({ success: true, data: loadLogs() });
  },

  // 同步状态：最近同步时间 / 已同步 CI 数 / 是否正在执行
  'GET /api/sync/ci/state': (_req: Request, res: Response) => {
    const state = loadState();
    res.json({
      success: true,
      data: {
        lastSyncAt: state.lastSyncAt,
        syncedCount: state.syncedIds.length,
        running,
      },
    });
  },

  // 触发同步：执行 scripts/sync-itop-ci.js 并记录日志
  'POST /api/sync/ci/run': async (req: Request, res: Response) => {
    const mode: SyncLog['mode'] = req.body?.mode === 'full' ? 'full' : 'incremental';
    const operator =
      typeof req.body?.operator === 'string' && req.body.operator
        ? req.body.operator
        : 'system';

    if (running) {
      res.status(409).json({
        success: false,
        errorMessage: '已有同步任务正在执行，请稍后再试',
      });
      return;
    }

    running = true;
    const startedAt = new Date().toISOString();
    try {
      const result = await runSyncScript(mode);
      const log = buildLog(mode, result, startedAt);
      appendLog(log);
      try {
        appendAuditRecord({
          action: 'ci_sync_run',
          targetType: 'sync',
          targetId: log.id,
          detail: `${log.mode === 'full' ? '全量' : '增量'}同步：新增 ${log.created} / 更新 ${log.updated} / 失败 ${log.failed}`,
          operator,
          after: JSON.stringify({
            source: result.source,
            skipped: result.skipped,
            startedAt: log.startedAt,
            finishedAt: log.finishedAt,
          }),
        });
      } catch (error) {
        console.warn('[sync-ci] 审计日志写入失败:', (error as Error).message);
      }
      res.json({ success: true, data: log });
    } catch (error) {
      const log = buildLog(
        mode,
        { ok: false, failed: 1, failures: [(error as Error).message] },
        startedAt,
      );
      log.message = `同步任务执行失败：${(error as Error).message}`;
      try {
        appendLog(log);
        appendAuditRecord({
          action: 'ci_sync_run',
          targetType: 'sync',
          targetId: log.id,
          detail: log.message,
          operator,
        });
      } catch (writeError) {
        console.warn('[sync-ci] 失败日志写入异常:', (writeError as Error).message);
      }
      res.status(500).json({
        success: false,
        errorMessage: log.message,
        data: log,
      });
    } finally {
      running = false;
    }
  },
};
