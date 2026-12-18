import type { Request, Response } from 'express';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { appendAuditRecord, getAuditLogs } from './audit';

/**
 * CI 同步 Webhook：变更工单闭环 → 资产变更
 *
 * 当变更工单关闭时，iTop（或前端）可调用此接口，
 * 触发受影响 CI 的同步，并写入审计日志。
 *
 * 流程：
 *   变更工单关闭 → POST /api/sync/ci-webhook → 触发 CI 同步 → 审计留痕
 *
 * 请求体：
 *   {
 *     "ticketId": "Change::12",
 *     "ticketType": "change",
 *     "title": "交换机升级",
 *     "ciBindings": [{"type":"device","id":"dev-001","name":"核心交换机"}],
 *     "operator": "admin"
 *   }
 */

const SYNC_SCRIPT = path.join(__dirname, '..', 'scripts', 'sync-itop-ci.js');
const ENABLE_AUTO_SYNC = process.env.SYNC_ON_CLOSE === 'true';

interface WebhookPayload {
  ticketId?: string;
  ticketType?: string;
  title?: string;
  ciBindings?: Array<{ type: string; id: string; name?: string }>;
  operator?: string;
}

export default {
  'POST /api/sync/ci-webhook': (req: Request, res: Response) => {
    const body = (req.body || {}) as WebhookPayload;
    const ticketId = body.ticketId || '';
    const ciList = body.ciBindings || [];

    if (!ticketId) {
      res.status(400).json({ success: false, errorMessage: 'ticketId 必填' });
      return;
    }

    const summary = `工单 ${ticketId} 关闭，涉及 ${ciList.length} 个 CI`;
    console.log(`[sync-webhook] ${summary}`);

    // 记录审计日志：变更工单闭环触发资产同步（与审计模块共用缓存与落盘）
    try {
      appendAuditRecord({
        action: 'ci_sync_trigger',
        targetType: 'workorder',
        targetId: ticketId,
        detail: `变更工单关闭触发 CI 同步：${body.title || ticketId}，涉及 ${ciList.length} 个资产`,
        operator: body.operator,
        after: JSON.stringify({ ciBindings: ciList, autoSync: ENABLE_AUTO_SYNC }),
      });
    } catch (e) {
      console.warn('[sync-webhook] 审计日志写入失败:', (e as Error).message);
    }

    // 自动同步：异步触发同步脚本（不阻塞响应）
    if (ENABLE_AUTO_SYNC) {
      const child = spawn(process.execPath, [SYNC_SCRIPT, '--mode=incremental'], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      console.log('[sync-webhook] 已触发异步 CI 同步');
    }

    res.json({
      success: true,
      data: {
        ticketId,
        ciCount: ciList.length,
        autoSync: ENABLE_AUTO_SYNC,
        message: ENABLE_AUTO_SYNC
          ? '已触发 CI 同步'
          : '已记录闭环事件；设置 SYNC_ON_CLOSE=true 可自动同步',
      },
    });
  },

  // 查询最近的闭环事件（用于前端展示）
  'GET /api/sync/ci-webhook/history': (_req: Request, res: Response) => {
    const events = getAuditLogs()
      .filter((l) => l.action === 'ci_sync_trigger')
      .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
      .slice(0, 20);
    res.json({ success: true, data: events });
  },
};
