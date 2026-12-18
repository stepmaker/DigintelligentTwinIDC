/**
 * API 路由集中定义（P2-1）
 *
 * 前端所有业务接口的基础路径统一在此维护，禁止在 service / 页面中硬编码。
 * 后端对应自描述接口：GET /api/_routes
 */

export const API_BASE = {
  governance: '/api/governance/v1',
  ops: '/api/ops/v1',
  power: '/api/power/v1',
  algo: '/api/algo/v1',
  tech: '/api/tech/v1',
  agent: '/api/agent/v1',
  itop: '/api/itop',
} as const;

export type ApiDomain = keyof typeof API_BASE;

/** 拼接完整接口路径，自动处理斜杠 */
export function apiPath(domain: ApiDomain, path = ''): string {
  const base = API_BASE[domain];
  if (!path) return base;
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}
