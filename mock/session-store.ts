import type { Request } from 'express';

/**
 * Mock 后端会话存储
 *
 * 登录成功后签发 access token / refresh token，后续接口通过
 * Authorization: Bearer <token> 鉴权。会话保存在服务端内存中：
 * 容器重启后需要重新登录（access token 5 分钟、refresh token 8 小时）。
 */
export interface MockSession {
  username: string;
  role: string;
  token: string;
  refreshToken: string;
  /** access token 过期时间戳 */
  expiresAt: number;
  /** refresh token 过期时间戳 */
  refreshExpiresAt: number;
}

const ACCESS_TTL_MS = 5 * 60 * 1000;
const REFRESH_TTL_MS = 8 * 60 * 60 * 1000;

const sessionsByToken = new Map<string, MockSession>();
const sessionsByRefresh = new Map<string, MockSession>();

const generateToken = (prefix: string) =>
  `${prefix}_${Math.random().toString(36).slice(2)}_${Date.now()}`;

/** 签发会话 */
export function issueSession(
  username: string,
  role: string,
): Pick<MockSession, 'token' | 'refreshToken' | 'expiresAt'> {
  const now = Date.now();
  const session: MockSession = {
    username,
    role,
    token: generateToken('tk'),
    refreshToken: generateToken('rt'),
    expiresAt: now + ACCESS_TTL_MS,
    refreshExpiresAt: now + REFRESH_TTL_MS,
  };
  sessionsByToken.set(session.token, session);
  sessionsByRefresh.set(session.refreshToken, session);
  return {
    token: session.token,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
  };
}

export function getBearerToken(req: Request): string | null {
  const auth = req.headers?.authorization;
  if (!auth) return null;
  const match = String(auth).match(/^Bearer\s+(.+)$/i);
  return match?.[1] || null;
}

function removeSession(session: MockSession): void {
  sessionsByToken.delete(session.token);
  sessionsByRefresh.delete(session.refreshToken);
}

/** 按 access token 获取有效会话；过期或不存在返回 null */
export function getSessionByToken(token?: string | null): MockSession | null {
  if (!token) return null;
  const session = sessionsByToken.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    removeSession(session);
    return null;
  }
  return session;
}

/** 从请求头解析并校验会话 */
export function getSessionFromRequest(req: Request): MockSession | null {
  return getSessionByToken(getBearerToken(req));
}

/** 用 refresh token 换取新的 access token */
export function refreshSession(
  refreshToken?: string,
): Pick<MockSession, 'token' | 'refreshToken' | 'expiresAt'> | null {
  if (!refreshToken) return null;
  const session = sessionsByRefresh.get(refreshToken);
  if (!session) return null;
  if (session.refreshExpiresAt <= Date.now()) {
    removeSession(session);
    return null;
  }
  sessionsByToken.delete(session.token);
  session.token = generateToken('tk');
  session.expiresAt = Date.now() + ACCESS_TTL_MS;
  sessionsByToken.set(session.token, session);
  return {
    token: session.token,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
  };
}

/** 注销会话（未指定 token 时清除该用户全部会话） */
export function revokeSession(token?: string | null): void {
  const session = token ? sessionsByToken.get(token) : null;
  if (session) {
    removeSession(session);
    return;
  }
  for (const item of Array.from(sessionsByToken.values())) {
    removeSession(item);
  }
}
