import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_USERS,
  ROLE_DEFINITIONS,
} from '../src/services/admin/constants';
import type { AdminUser, DataScope, RoleCode } from '../src/services/admin/types';
import { getSessionFromRequest, type MockSession } from './session-store';

/**
 * 用户数据真实后端存储
 *
 * - 数据落盘 ./data/users.json（Docker 部署复用 audit-data 卷）
 * - 首次启动以 DEFAULT_USERS 作为种子账号，初始密码统一为 ant.design
 * - 口令使用 scrypt + 随机盐哈希，接口返回时剔除哈希字段
 */
export const DEFAULT_PASSWORD = 'ant.design';

interface StoredUser extends AdminUser {
  passwordHash?: string;
  passwordUpdatedAt?: string;
}

interface PublicInput {
  username?: string;
  name?: string;
  email?: string;
  department?: string;
  role?: RoleCode;
  status?: 'active' | 'disabled';
  dataScope?: DataScope;
  password?: string;
}

const DATA_DIR = process.env.AUDIT_DATA_DIR || path.join(process.cwd(), 'data');
const FILE = process.env.USERS_FILE || path.join(DATA_DIR, 'users.json');

const ROLE_CODES = ROLE_DEFINITIONS.map((item) => item.code);

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(12).toString('hex');
  const digest = crypto.scryptSync(password, salt, 32).toString('hex');
  return `scrypt$${salt}$${digest}`;
}

function verifyPassword(password: string, stored?: string): boolean {
  if (!stored) return password === DEFAULT_PASSWORD;
  const [algo, salt, digest] = stored.split('$');
  if (algo !== 'scrypt' || !salt || !digest) return false;
  const actual = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(digest, 'hex');
  return (
    actual.length === expected.length && crypto.timingSafeEqual(actual, expected)
  );
}

function seedUsers(): StoredUser[] {
  return DEFAULT_USERS.map((user) => ({
    ...user,
    passwordHash: hashPassword(DEFAULT_PASSWORD),
    passwordUpdatedAt: undefined,
  }));
}

let users: StoredUser[] | null = null;

function persist(next: StoredUser[]): void {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);
}

function load(): StoredUser[] {
  if (users) return users;
  try {
    const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    users = Array.isArray(parsed) ? parsed : seedUsers();
  } catch (error) {
    users = seedUsers();
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[users] 用户数据读取失败，已重置为种子账号:', error);
    }
    try {
      persist(users);
    } catch (writeError) {
      console.error('[users] 初始化用户数据失败:', writeError);
    }
  }
  return users;
}

function save(next: StoredUser[]): void {
  persist(next);
  users = next;
}

/** 接口输出：剔除口令哈希等敏感字段 */
export function toPublicUser(user: StoredUser): AdminUser {
  const { passwordHash: _hash, passwordUpdatedAt: _updatedAt, ...rest } = user;
  return rest;
}

export function findUserByUsername(username?: string): StoredUser | undefined {
  if (!username) return undefined;
  return load().find((user) => user.username === username);
}

/** 登录校验：账号存在、启用、口令正确 */
export function verifyLogin(
  username: string,
  password: string,
): { ok: true; user: StoredUser } | { ok: false; reason: string } {
  const user = findUserByUsername(username);
  if (!user) return { ok: false, reason: '账号或密码不正确' };
  if (user.status === 'disabled') return { ok: false, reason: '账号已停用' };
  if (!verifyPassword(password, user.passwordHash)) {
    return { ok: false, reason: '账号或密码不正确' };
  }
  return { ok: true, user };
}

function auth(
  req: Request,
  res: Response,
  allowedRoles?: string[],
): MockSession | null {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({
      success: false,
      errorCode: '401',
      errorMessage: '登录已过期，请重新登录！',
    });
    return null;
  }
  if (allowedRoles && !allowedRoles.includes(session.role)) {
    res.status(403).json({
      success: false,
      errorCode: '403',
      errorMessage: '无权访问该资源',
    });
    return null;
  }
  return session;
}

function findById(id: string): StoredUser | undefined {
  return load().find((user) => user.id === id);
}

export default {
  'GET /api/admin/users': (req: Request, res: Response) => {
    if (!auth(req, res, ['admin', 'engineer'])) return;
    res.json({ success: true, data: load().map(toPublicUser) });
  },

  'POST /api/admin/users': (req: Request, res: Response) => {
    if (!auth(req, res, ['admin'])) return;
    const input = (req.body || {}) as PublicInput;
    const username = String(input.username || '').trim();
    const name = String(input.name || '').trim();
    if (!username || !name) {
      res.status(400).json({
        success: false,
        errorMessage: '账号与姓名不能为空',
      });
      return;
    }
    if (findUserByUsername(username)) {
      res.status(409).json({ success: false, errorMessage: '账号已存在' });
      return;
    }
    if (!input.role || !ROLE_CODES.includes(input.role)) {
      res.status(400).json({ success: false, errorMessage: '角色不合法' });
      return;
    }
    const password = String(input.password || '');
    if (password.length < 6 || password.length > 32) {
      res.status(400).json({
        success: false,
        errorMessage: '初始密码长度需为 6-32 位',
      });
      return;
    }
    const user: StoredUser = {
      id: `u-${Date.now()}`,
      username,
      name,
      email: input.email?.trim() || undefined,
      department: input.department?.trim() || undefined,
      role: input.role,
      status: input.status === 'disabled' ? 'disabled' : 'active',
      dataScope: input.dataScope ?? { type: 'all' },
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(password),
      passwordUpdatedAt: new Date().toISOString(),
    };
    save([...load(), user]);
    res.json({ success: true, data: toPublicUser(user) });
  },

  'PUT /api/admin/users/:id': (req: Request, res: Response) => {
    if (!auth(req, res, ['admin'])) return;
    const target = findById(String(req.params.id));
    if (!target) {
      res.status(404).json({ success: false, errorMessage: '用户不存在' });
      return;
    }
    const input = (req.body || {}) as PublicInput;
    if (input.role && !ROLE_CODES.includes(input.role)) {
      res.status(400).json({ success: false, errorMessage: '角色不合法' });
      return;
    }
    // 内置管理员保护：不允许停用或降级，避免系统失去管理员
    if (target.username === 'admin') {
      if (input.status === 'disabled' || (input.role && input.role !== 'admin')) {
        res.status(400).json({
          success: false,
          errorMessage: '内置管理员账号不允许停用或修改角色',
        });
        return;
      }
    }
    const next: StoredUser = {
      ...target,
      name: input.name?.trim() ?? target.name,
      email: input.email?.trim() ?? target.email,
      department: input.department?.trim() ?? target.department,
      role: input.role ?? target.role,
      status: input.status ?? target.status,
      dataScope: input.dataScope ?? target.dataScope,
    };
    if (input.password) {
      if (input.password.length < 6 || input.password.length > 32) {
        res.status(400).json({
          success: false,
          errorMessage: '密码长度需为 6-32 位',
        });
        return;
      }
      next.passwordHash = hashPassword(input.password);
      next.passwordUpdatedAt = new Date().toISOString();
    }
    save(load().map((user) => (user.id === target.id ? next : user)));
    res.json({ success: true, data: toPublicUser(next) });
  },

  'DELETE /api/admin/users/:id': (req: Request, res: Response) => {
    if (!auth(req, res, ['admin'])) return;
    const target = findById(String(req.params.id));
    if (!target) {
      res.status(404).json({ success: false, errorMessage: '用户不存在' });
      return;
    }
    if (target.username === 'admin') {
      res.status(400).json({
        success: false,
        errorMessage: '内置管理员账号不允许删除',
      });
      return;
    }
    save(load().filter((user) => user.id !== target.id));
    res.json({ success: true, data: { id: target.id } });
  },

  'POST /api/admin/users/change-password': (req: Request, res: Response) => {
    const session = auth(req, res);
    if (!session) return;
    const { oldPassword, newPassword } = req.body || {};
    const user = findUserByUsername(session.username);
    if (!user) {
      res.status(404).json({ success: false, errorMessage: '用户不存在' });
      return;
    }
    if (!verifyPassword(String(oldPassword || ''), user.passwordHash)) {
      res.status(400).json({ success: false, errorMessage: '当前密码不正确' });
      return;
    }
    if (String(oldPassword) === String(newPassword)) {
      res.status(400).json({
        success: false,
        errorMessage: '新密码不能与当前密码相同',
      });
      return;
    }
    if (String(newPassword || '').length < 6 || String(newPassword).length > 32) {
      res.status(400).json({
        success: false,
        errorMessage: '新密码长度需为 6-32 位',
      });
      return;
    }
    const next: StoredUser = {
      ...user,
      passwordHash: hashPassword(String(newPassword)),
      passwordUpdatedAt: new Date().toISOString(),
    };
    save(load().map((item) => (item.id === user.id ? next : item)));
    res.json({ success: true, data: { message: '密码已更新' } });
  },
};
