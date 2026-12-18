import type { Request, Response } from 'express';

/**
 * 系统设置 Mock 接口
 *
 * 只返回脱敏后的环境变量快照，API Key 明文不会下发到浏览器。
 */
function maskSecret(value?: string, visible = 4): string {
  const text = (value || '').trim();
  if (!text) return '';
  if (text.length <= visible * 2) return '*'.repeat(text.length);
  return `${text.slice(0, visible)}****${text.slice(-visible)}`;
}

export default {
  'GET /api/admin/system/settings': (_req: Request, res: Response) => {
    const apiKey = process.env.ITOP_API_KEY || '';
    res.json({
      success: true,
      data: {
        itopBaseUrl: process.env.ITOP_BASE_URL || 'http://localhost:8080',
        itopApiUser: process.env.ITOP_API_USER || 'workorder_api',
        itopApiKeyMasked: maskSecret(apiKey),
        itopApiKeyConfigured: Boolean(apiKey),
        ciSyncIntervalMin: Number(process.env.SYNC_INTERVAL_MIN || 5),
        nodeEnv: process.env.NODE_ENV || 'development',
        updatedAt: new Date().toISOString(),
      },
    });
  },
};
