import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ROLE_DEFINITIONS } from '../src/services/admin/constants';
import { getSessionFromRequest } from './session-store';

/**
 * 菜单显隐配置真实后端存储（Node 侧持久化）
 *
 * - 数据落盘为 JSON 文件，默认 ./data/menu-visibility.json
 * - 可通过 AUDIT_DATA_DIR / MENU_VISIBILITY_FILE 指定目录或文件
 *   （Docker 部署复用 audit-data 卷，容器重建不丢失配置）
 * - 结构：{ [roleCode]: hiddenMenuPaths[] }
 */
type RoleMenuVisibility = Record<string, string[]>;

const DATA_DIR = process.env.AUDIT_DATA_DIR || path.join(process.cwd(), 'data');
const FILE =
  process.env.MENU_VISIBILITY_FILE ||
  path.join(DATA_DIR, 'menu-visibility.json');
let cache: RoleMenuVisibility | null = null;

function persist(next: RoleMenuVisibility): void {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  fs.renameSync(tmp, FILE);
}

function load(): RoleMenuVisibility {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    cache = {};
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[menu-visibility] 配置文件读取失败，已重置:', error);
    }
    try {
      persist(cache);
    } catch (writeError) {
      console.error('[menu-visibility] 初始化配置文件失败:', writeError);
    }
  }
  cache = cache ?? {};
  return cache;
}

function isKnownRole(role: string): boolean {
  return ROLE_DEFINITIONS.some((item) => item.code === role);
}

function normalizePaths(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null;
  return Array.from(
    new Set(
      input
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

export default {
  'GET /api/admin/menu-visibility': (req: Request, res: Response) => {
    // 所有已登录角色都需要读取菜单配置来渲染左侧导航
    if (!getSessionFromRequest(req)) {
      res.status(401).json({
        success: false,
        errorCode: '401',
        errorMessage: '登录已过期，请重新登录！',
      });
      return;
    }
    res.json({ success: true, data: load() });
  },

  'PUT /api/admin/menu-visibility/:role': (req: Request, res: Response) => {
    const session = getSessionFromRequest(req);
    if (!session) {
      res.status(401).json({
        success: false,
        errorCode: '401',
        errorMessage: '登录已过期，请重新登录！',
      });
      return;
    }
    // 仅管理员可修改菜单显隐配置（对应系统管理 ADMIN_WRITE 权限）
    if (session.role !== 'admin') {
      res.status(403).json({
        success: false,
        errorCode: '403',
        errorMessage: '仅管理员可以修改菜单显隐配置',
      });
      return;
    }
    const role = String(req.params.role || '');
    if (!isKnownRole(role)) {
      res.status(400).json({
        success: false,
        errorMessage: `未知角色：${role}`,
      });
      return;
    }
    const paths = normalizePaths(req.body?.paths);
    if (!paths) {
      res.status(400).json({
        success: false,
        errorMessage: 'paths 必须为字符串数组',
      });
      return;
    }
    const next = { ...load(), [role]: paths };
    try {
      persist(next);
    } catch (error) {
      console.error('[menu-visibility] 配置写入失败:', error);
      res.status(500).json({
        success: false,
        errorMessage: '菜单配置写入失败',
      });
      return;
    }
    cache = next;
    res.json({ success: true, data: next });
  },
};
