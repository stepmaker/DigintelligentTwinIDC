/**
 * S6 角色权限与数据范围模块
 *
 * 挂载：
 *   /roles               角色与授权
 *   /permissions         权限点字典
 *   /me                  当前身份
 *   /user-scopes         用户数据范围
 */
const express = require('express');
const { query, withTransaction } = require('../db');
const { AppError, success, asyncHandler } = require('../middleware/errors');
const { requirePerm } = require('../middleware/auth');
const { recordChange } = require('../middleware/audit');
const { SCOPE_DATACENTER } = require('../engines/scope');

const SCOPE_TYPES = ['datacenter'];

function formatNow() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

async function findRole(id) {
  const rows = await query('SELECT * FROM dg_sys_role WHERE id = ? AND deleted = 0', [id]);
  return rows[0] || null;
}

async function loadRolePermCodes(roleIds) {
  const map = new Map();
  if (!roleIds || roleIds.length === 0) return map;
  const placeholders = roleIds.map(() => '?').join(',');
  const rows = await query(
    `SELECT rp.role_id, p.perm_code
       FROM dg_sys_role_perm rp
       JOIN dg_sys_permission p ON p.id = rp.perm_id
      WHERE rp.role_id IN (${placeholders})
      ORDER BY p.id`,
    roleIds,
  );
  for (const row of rows) {
    const list = map.get(row.role_id) || [];
    list.push(row.perm_code);
    map.set(row.role_id, list);
  }
  return map;
}

function createRoleRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));

  // 角色列表（含授权点）
  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const roles = await query(
        'SELECT * FROM dg_sys_role WHERE deleted = 0 ORDER BY id ASC',
      );
      const permMap = await loadRolePermCodes(roles.map((row) => row.id));
      success(
        res,
        roles.map((row) => ({
          id: row.id,
          roleCode: row.role_code,
          roleName: row.role_name,
          permissions: permMap.get(row.id) || [],
          createTime: row.create_time,
          updateTime: row.update_time,
        })),
        req,
      );
    }),
  );

  // 角色授权
  router.put(
    '/:id/permissions',
    requirePerm('governance:write'),
    asyncHandler(async (req, res) => {
      if (!/^\d+$/.test(String(req.params.id))) {
        throw new AppError('DG-4001', 'id 非法');
      }
      const roleId = Number(req.params.id);
      const role = await findRole(roleId);
      if (!role) throw new AppError('DG-4040', '角色不存在', 404);

      const permCodes = Array.isArray(req.body?.permCodes) ? req.body.permCodes : null;
      if (!permCodes) throw new AppError('DG-4001', 'permCodes 必须为数组');
      if (permCodes.length === 0) throw new AppError('DG-4001', '至少保留一个权限点');

      const uniqueCodes = [...new Set(permCodes.map((code) => String(code)))];
      const placeholders = uniqueCodes.map(() => '?').join(',');
      const perms =
        uniqueCodes.length > 0
          ? await query(
              `SELECT id, perm_code FROM dg_sys_permission WHERE perm_code IN (${placeholders})`,
              uniqueCodes,
            )
          : [];
      if (perms.length !== uniqueCodes.length) {
        const existing = new Set(perms.map((row) => row.perm_code));
        const missing = uniqueCodes.filter((code) => !existing.has(code));
        throw new AppError('DG-4001', `存在无效权限点: ${missing.join(',')}`);
      }

      const before = (await loadRolePermCodes([roleId])).get(roleId) || [];
      const now = formatNow();

      await withTransaction(async (conn) => {
        await conn.execute('DELETE FROM dg_sys_role_perm WHERE role_id = ?', [roleId]);
        for (const perm of perms) {
          await conn.execute(
            'INSERT INTO dg_sys_role_perm (role_id, perm_id, create_time) VALUES (?, ?, ?)',
            [roleId, perm.id, now],
          );
        }
        await conn.execute(
          'UPDATE dg_sys_role SET update_time = ? WHERE id = ?',
          [now, roleId],
        );
        await recordChange(conn, {
          bizType: 'role',
          bizId: roleId,
          changeType: 'update',
          before: { roleCode: role.role_code, permissions: before },
          after: { roleCode: role.role_code, permissions: uniqueCodes },
          operator: req.ctx.operator,
        });
      });

      const after = (await loadRolePermCodes([roleId])).get(roleId) || [];
      success(
        res,
        {
          id: roleId,
          roleCode: role.role_code,
          roleName: role.role_name,
          permissions: after,
        },
        req,
      );
    }),
  );

  return router;
}

function createPermissionRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const rows = await query(
        'SELECT id, perm_code, perm_name FROM dg_sys_permission ORDER BY id ASC',
      );
      success(
        res,
        rows.map((row) => ({
          id: row.id,
          permCode: row.perm_code,
          permName: row.perm_name,
        })),
        req,
      );
    }),
  );

  /**
   * 权限总览：角色/权限点/授权映射/数据范围统计 + 权限矩阵 + 范围资产覆盖
   * 资产覆盖按 机房 维度聚合 dg_asset，体现机房/机柜/设备/网络数据口径。
   */
  router.get(
    '/overview',
    asyncHandler(async (req, res) => {
      const [roles, perms, rolePerms, scopes, scopeTypes, assetRows, unboundRows] =
        await Promise.all([
        query('SELECT id, role_code, role_name FROM dg_sys_role WHERE deleted = 0 ORDER BY id ASC'),
        query('SELECT id, perm_code, perm_name FROM dg_sys_permission ORDER BY id ASC'),
        query(
          `SELECT r.role_code, p.perm_code
             FROM dg_sys_role_perm rp
             JOIN dg_sys_role r ON r.id = rp.role_id AND r.deleted = 0
             JOIN dg_sys_permission p ON p.id = rp.perm_id
            ORDER BY p.id`,
        ),
        query('SELECT * FROM dg_user_scope ORDER BY id DESC LIMIT 500'),
        query(
          'SELECT scope_type, COUNT(*) AS c FROM dg_user_scope GROUP BY scope_type',
        ),
        query(
          `SELECT COALESCE(a.datacenter_code, c.datacenter_code) AS dc,
                  COUNT(*) AS total,
                  COUNT(DISTINCT a.cabinet_code) AS cabinets,
                  SUM(CASE WHEN a.entity_type = 'device' AND a.itop_class = 'Server' THEN 1 ELSE 0 END) AS servers,
                  SUM(CASE WHEN a.itop_class = 'NetworkDevice' THEN 1 ELSE 0 END) AS networks
             FROM dg_asset a
             LEFT JOIN dg_asset c
               ON c.asset_code = a.cabinet_code AND c.entity_type = 'cabinet' AND c.deleted = 0
            WHERE a.deleted = 0 AND COALESCE(a.datacenter_code, c.datacenter_code) IS NOT NULL
            GROUP BY COALESCE(a.datacenter_code, c.datacenter_code)`,
        ),
        query(
          `SELECT COUNT(*) AS c
             FROM dg_asset a
             LEFT JOIN dg_asset c
               ON c.asset_code = a.cabinet_code AND c.entity_type = 'cabinet' AND c.deleted = 0
            WHERE a.deleted = 0 AND a.entity_type = 'device'
              AND COALESCE(a.datacenter_code, c.datacenter_code) IS NULL`,
        ),
      ]);

      const roleByCode = new Map(roles.map((row) => [row.role_code, row]));
      const matrixMap = new Map();
      for (const perm of perms) {
        matrixMap.set(perm.perm_code, {
          permCode: perm.perm_code,
          permName: perm.perm_name,
          roles: [],
        });
      }
      for (const row of rolePerms) {
        const item = matrixMap.get(row.perm_code);
        if (item && !item.roles.includes(row.role_code)) item.roles.push(row.role_code);
      }

      const assetByDc = new Map(
        assetRows.map((row) => [
          row.dc,
          {
            cabinets: Number(row.cabinets || 0),
            servers: Number(row.servers || 0),
            networks: Number(row.networks || 0),
            total: Number(row.total || 0),
          },
        ]),
      );

      const scopeCoverage = scopes.map((row) => {
        const asset = assetByDc.get(row.scope_value) || {
          cabinets: 0,
          servers: 0,
          networks: 0,
          total: 0,
        };
        return {
          id: row.id,
          username: row.username,
          scopeType: row.scope_type,
          scopeValue: row.scope_value,
          createTime: row.create_time,
          ...asset,
        };
      });

      const byScopeType = {};
      for (const row of scopeTypes) byScopeType[row.scope_type] = Number(row.c);

      success(
        res,
        {
          roleCount: roles.length,
          permissionCount: perms.length,
          assignmentCount: rolePerms.length,
          scopeCount: scopes.length,
          userCount: new Set(scopes.map((row) => row.username)).size,
          byScopeType,
          roles: roles.map((row) => ({
            id: row.id,
            roleCode: row.role_code,
            roleName: row.role_name,
          })),
          permissionMatrix: [...matrixMap.values()],
          scopeCoverage,
          unboundDevices: Number(unboundRows[0]?.c || 0),
          unknownRoles: [...new Set(rolePerms.map((row) => row.role_code))]
            .filter((code) => !roleByCode.has(code))
            .sort(),
        },
        req,
      );
    }),
  );

  return router;
}

function createMeRouter() {
  const router = express.Router();

  router.get(
    '/permissions',
    asyncHandler(async (req, res) => {
      success(
        res,
        {
          operator: req.ctx.operator,
          role: req.ctx.role,
          permissions: req.ctx.perms || [],
        },
        req,
      );
    }),
  );

  return router;
}

function createUserScopeRouter() {
  const router = express.Router();
  router.use(requirePerm('governance:read'));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const where = ['1 = 1'];
      const values = [];
      if (req.query.username) {
        where.push('username = ?');
        values.push(String(req.query.username));
      }
      if (req.query.scopeType) {
        where.push('scope_type = ?');
        values.push(String(req.query.scopeType));
      }
      const rows = await query(
        `SELECT * FROM dg_user_scope WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 500`,
        values,
      );
      success(
        res,
        rows.map((row) => ({
          id: row.id,
          username: row.username,
          scopeType: row.scope_type,
          scopeValue: row.scope_value,
          createTime: row.create_time,
        })),
        req,
      );
    }),
  );

  router.post(
    '/',
    requirePerm('governance:write'),
    asyncHandler(async (req, res) => {
      const username = String(req.body?.username || '').trim();
      const scopeType = String(req.body?.scopeType || SCOPE_DATACENTER).trim();
      const scopeValue = String(req.body?.scopeValue || '').trim();

      if (!username || username.length > 64) {
        throw new AppError('DG-4001', 'username 非法');
      }
      if (!SCOPE_TYPES.includes(scopeType)) {
        throw new AppError('DG-4001', `scopeType 需为 ${SCOPE_TYPES.join('|')}`);
      }
      if (!scopeValue || scopeValue.length > 128) {
        throw new AppError('DG-4001', 'scopeValue 非法');
      }

      const existing = await query(
        'SELECT id FROM dg_user_scope WHERE username = ? AND scope_type = ? AND scope_value = ?',
        [username, scopeType, scopeValue],
      );
      if (existing.length > 0) {
        throw new AppError('DG-4002', '该数据范围已存在', 409);
      }

      const now = formatNow();
      const id = await withTransaction(async (conn) => {
        const [result] = await conn.execute(
          'INSERT INTO dg_user_scope (username, scope_type, scope_value, create_time) VALUES (?, ?, ?, ?)',
          [username, scopeType, scopeValue, now],
        );
        await recordChange(conn, {
          bizType: 'user_scope',
          bizId: result.insertId,
          changeType: 'create',
          before: null,
          after: { username, scopeType, scopeValue },
          operator: req.ctx.operator,
        });
        return result.insertId;
      });

      success(
        res,
        { id, username, scopeType, scopeValue, createTime: now },
        req,
      );
    }),
  );

  router.delete(
    '/:id',
    requirePerm('governance:write'),
    asyncHandler(async (req, res) => {
      if (!/^\d+$/.test(String(req.params.id))) {
        throw new AppError('DG-4001', 'id 非法');
      }
      const id = Number(req.params.id);
      const rows = await query('SELECT * FROM dg_user_scope WHERE id = ?', [id]);
      if (rows.length === 0) throw new AppError('DG-4040', '数据范围不存在', 404);
      const before = rows[0];

      await withTransaction(async (conn) => {
        await conn.execute('DELETE FROM dg_user_scope WHERE id = ?', [id]);
        await recordChange(conn, {
          bizType: 'user_scope',
          bizId: id,
          changeType: 'delete',
          before: {
            username: before.username,
            scopeType: before.scope_type,
            scopeValue: before.scope_value,
          },
          after: null,
          operator: req.ctx.operator,
        });
      });

      success(res, { id }, req);
    }),
  );

  return router;
}

module.exports = {
  createRoleRouter,
  createPermissionRouter,
  createMeRouter,
  createUserScopeRouter,
};
