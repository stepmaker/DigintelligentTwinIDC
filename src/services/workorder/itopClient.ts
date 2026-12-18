/**
 * iTop REST API 基础封装
 *
 * 所有工单相关调用都走 itopRequest 这一个入口：
 *   itopRequest({ operation, class, fields, ... })
 *
 * iTop REST API 约定（本机 3.3 实测结论）：
 *   1. 必须用 POST，认证参数放请求体（表单编码）
 *      —— GET 方式把 auth_user/auth_pwd 放 URL query 在 3.3 上会返回 Invalid login
 *   2. 请求体三个字段：auth_user、auth_pwd、json_data（业务 JSON 的原始字符串）
 *   3. 端点：/webservices/rest.php?version=1.3
 *   4. version 1.3 不支持 core/check，可用 core/get 做连通性探测
 *
 * 生产部署注意：
 *   前端不直连 iTop，统一走 Umi proxy 的 /api/itop → iTop 的 rewrite
 *   （见 config/proxy.ts）。这样既绕开 CORS，也不在浏览器暴露 API Key。
 */

import { request } from '@umijs/max';
import { API_BASE } from '../route-paths';
import type { ITopRequest, ITopResponse, TicketStatus } from './types';
import { parseStatus } from './types';

// ========= 连接配置（从环境变量读，禁止硬编码）=========

const ITOP_BASE_PATH = API_BASE.itop;
const ITOP_VERSION = '1.3';
const ITOP_API_USER = process.env.ITOP_API_USER || 'workorder_api';
const ITOP_API_KEY = process.env.ITOP_API_KEY || '';

/** iTop 是否配置了 API Key（没配就返回空 mock 数据） */
export function isITopConfigured(): boolean {
  return !!ITOP_API_KEY && ITOP_API_KEY !== 'your_api_key_here';
}

/** 调试日志开关 */
const DEBUG_ITOP = process.env.NODE_ENV !== 'production';

// ========= 核心方法 =========

/**
 * iTop REST API 统一请求入口
 *
 * @returns ITopResponse<code=0 表示成功>
 *          网络错误 / API Key 错误 / 超时 → code=-1 不抛出（上层能兜底）
 */
export async function itopRequest<T = Record<string, unknown>>(
  params: ITopRequest,
): Promise<ITopResponse<T>> {
  // iTop 3.3 只接受 POST + 表单编码的认证参数
  const url = `${ITOP_BASE_PATH}?version=${ITOP_VERSION}`;

  if (DEBUG_ITOP) {
    console.log('[iTop →]', params.operation, params.class ?? '', params.key ?? '');
  }

  try {
    // PHP 侧从 $_POST 读取认证参数，必须是表单编码而不是 JSON body。
    // 注意：@umijs/max 的 request 基于 axios，不支持 umi-request 的 requestType: 'form'，
    // 必须显式用 URLSearchParams 序列化，否则 iTop 会返回 Invalid login。
    const form = new URLSearchParams();
    form.set('auth_user', ITOP_API_USER);
    form.set('auth_pwd', ITOP_API_KEY);
    form.set('json_data', JSON.stringify(params));

    const res = await request<ITopResponse<T>>(url, {
      method: 'POST',
      data: form,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      // 绕过 Umi 默认错误处理（iTop 返回不是标准 APIResponse）
      skipErrorHandler: true,
      // 超时 15 秒（避免 iTop 不可达时页面卡死）
      timeout: 15000,
    });

    if (DEBUG_ITOP) {
      console.log('[iTop ←] code=', res.code, 'msg=', res.message?.slice(0, 80));
    }

    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown network error';
    console.error('[iTop] request failed:', params.operation, params.class, '-', msg);
    return {
      code: -1,
      message: msg,
    };
  }
}

// ========= 工具方法 =========

/**
 * 把 iTop 响应的 objects map 转成数组
 * iTop 返回格式：{ objects: { "Incident::1": { class, key, fields }, ... } }
 */
export function objectsToArray<T>(
  response: ITopResponse<T>,
): Array<import('./types').ITopObject<T>> {
  if (!response.objects) return [];
  return Object.values(response.objects);
}

/**
 * 从 iTop 原始状态字符串提取 TicketStatus 枚举
 * "assigned" → assigned, "In progress" → in_progress ...
 */
export function parseITopStatus(iTopStatus: string): TicketStatus {
  return parseStatus(iTopStatus);
}

/**
 * 拆分 iTop 复合 key
 * "Incident::12" → { className: 'Incident', id: '12' }
 *
 * 注意：iTop REST 的 class 与 key 是两个独立参数，
 * key 只能是数字 ID 或 OQL，不能直接传 "Incident::12"。
 */
export function splitItopKey(itopKey: string): {
  className: string;
  id: string;
} {
  const idx = itopKey.indexOf('::');
  if (idx === -1) return { className: '', id: itopKey };
  return {
    className: itopKey.slice(0, idx),
    id: itopKey.slice(idx + 2),
  };
}

/** 组装 iTop 复合 key */
export function buildItopKey(className: string, id: string): string {
  return `${className}::${id}`;
}
