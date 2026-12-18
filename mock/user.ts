import type { Request, Response } from 'express';
import { ROLE_DEFINITIONS } from '../src/services/admin/constants';
import {
  getBearerToken,
  getSessionFromRequest,
  issueSession,
  refreshSession,
  revokeSession,
} from './session-store';
import {
  findUserByUsername,
  toPublicUser,
  verifyLogin,
} from './user-store';

const waitTime = (time: number = 100) => {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve(true);
    }, time);
  });
};

async function getFakeCaptcha(_req: Request, res: Response) {
  await waitTime(2000);
  return res.json('captcha-xxx');
}

const { ANT_DESIGN_PRO_ONLY_DO_NOT_USE_IN_YOUR_PRODUCTION } = process.env;

/**
 * 当前用户的角色，如果为空代表没登录
 * current user access， if is '', user need login
 * 如果是 pro 的预览，默认是有权限的
 */
let currentRole =
  ANT_DESIGN_PRO_ONLY_DO_NOT_USE_IN_YOUR_PRODUCTION === 'site' ? 'admin' : '';
let currentUsername =
  ANT_DESIGN_PRO_ONLY_DO_NOT_USE_IN_YOUR_PRODUCTION === 'site' ? 'admin' : '';

const getAccess = () => {
  return currentRole;
};

const getPermissions = (role: string) => {
  if (role === 'admin') return ['*'];
  return ROLE_DEFINITIONS.find((item) => item.code === role)?.permissions ?? [];
};


// 代码中会兼容本地 service mock 以及部署站点的静态数据
export default {
  // 支持值为 Object 和 Array
  'GET /api/currentUser': (req: Request, res: Response) => {
    const session = getSessionFromRequest(req);
    // 携带了 token 但会话无效（过期 / 注销 / 服务重启）
    if (getBearerToken(req) && !session) {
      res.status(401).send({
        data: {
          isLogin: false,
        },
        errorCode: '401',
        errorMessage: '登录已过期，请重新登录！',
        success: true,
      });
      return;
    }
    const access = session?.role || getAccess();
    const username = session?.username || currentUsername;
    if (!access) {
      res.status(401).send({
        data: {
          isLogin: false,
        },
        errorCode: '401',
        errorMessage: '请先登录！',
        success: true,
      });
      return;
    }
    const record = findUserByUsername(username);
    // 会话有效但后端用户已被删除
    if (session && !record) {
      res.status(401).send({
        data: {
          isLogin: false,
        },
        errorCode: '401',
        errorMessage: '账号不存在或已被删除，请重新登录！',
        success: true,
      });
      return;
    }
    const role = record?.role || access;
    res.send({
      success: true,
      data: {
        ...(record ? toPublicUser(record) : {}),
        name: record?.name || '未命名用户',
        username,
        // 后台 RBAC 使用：角色 / 权限 / 数据范围
        role,
        permissions: getPermissions(role),
        dataScope: record?.dataScope ?? { type: 'all' },
        // 离线部署：默认头像使用本地静态资源，个人中心上传后以本地存储为准
        avatar: '/logo.png',
        userid: '00000001',
        email: record?.email || 'antdesign@alipay.com',
        signature: '海纳百川，有容乃大',
        title: '交互专家',
        group: record?.department || '蚂蚁金服－某某某事业群－某某平台部－某某技术部－UED',
        tags: [
          {
            key: '0',
            label: '很有想法的',
          },
          {
            key: '1',
            label: '专注设计',
          },
          {
            key: '2',
            label: '辣~',
          },
          {
            key: '3',
            label: '大长腿',
          },
          {
            key: '4',
            label: '川妹子',
          },
          {
            key: '5',
            label: '海纳百川',
          },
        ],
        notifyCount: 12,
        unreadCount: 11,
        country: 'China',
        access: role,
        geographic: {
          province: {
            label: '浙江省',
            key: '330000',
          },
          city: {
            label: '杭州市',
            key: '330100',
          },
        },
        address: '西湖区工专路 77 号',
        phone: '0752-268888888',
      },
    });
  },
  // GET POST 可省略
  'GET /api/users': [
    {
      key: '1',
      name: 'John Brown',
      age: 32,
      address: 'New York No. 1 Lake Park',
    },
    {
      key: '2',
      name: 'Jim Green',
      age: 42,
      address: 'London No. 1 Lake Park',
    },
    {
      key: '3',
      name: 'Joe Black',
      age: 32,
      address: 'Sidney No. 1 Lake Park',
    },
  ],
  'POST /api/login/account': async (req: Request, res: Response) => {
    const { password, username, type } = req.body;
    await waitTime(2000);
    const result = verifyLogin(String(username || '').trim(), String(password || ''));
    if (result.ok) {
      const role = result.user.role;
      const session = issueSession(result.user.username, role);
      res.send({
        status: 'ok',
        type,
        currentAuthority: role,
        ...session,
      });
      currentRole = role;
      currentUsername = result.user.username;
      return;
    }
    if (type === 'mobile') {
      const session = issueSession('admin', 'admin');
      res.send({
        status: 'ok',
        type,
        currentAuthority: 'admin',
        ...session,
      });
      currentRole = 'admin';
      currentUsername = 'admin';
      return;
    }

    res.send({
      status: 'error',
      type,
      currentAuthority: 'guest',
      errorMessage: result.reason,
    });
    currentRole = 'guest';
    currentUsername = '';
  },
  'POST /api/login/outLogin': (req: Request, res: Response) => {
    revokeSession(getBearerToken(req));
    currentRole = '';
    currentUsername = '';
    res.send({ data: {}, success: true });
  },
  'POST /api/login/refresh': (req: Request, res: Response) => {
    const { refreshToken } = req.body || {};
    const session = refreshSession(refreshToken);
    if (!session) {
      res.status(401).send({
        success: false,
        errorMessage: 'Invalid refresh token',
      });
      return;
    }
    res.send({ success: true, data: session });
  },
  'POST /api/register': (_req: Request, res: Response) => {
    res.send({ status: 'ok', currentAuthority: 'user', success: true });
  },
  'GET /api/500': (_req: Request, res: Response) => {
    res.status(500).send({
      timestamp: 1513932555104,
      status: 500,
      error: 'error',
      message: 'error',
      path: '/base/category/list',
    });
  },
  'GET /api/404': (_req: Request, res: Response) => {
    res.status(404).send({
      timestamp: 1513932643431,
      status: 404,
      error: 'Not Found',
      message: 'No message available',
      path: '/base/category/list/2121212',
    });
  },
  'GET /api/403': (_req: Request, res: Response) => {
    res.status(403).send({
      timestamp: 1513932555104,
      status: 403,
      error: 'Forbidden',
      message: 'Forbidden',
      path: '/base/category/list',
    });
  },
  'GET /api/401': (_req: Request, res: Response) => {
    res.status(401).send({
      timestamp: 1513932555104,
      status: 401,
      error: 'Unauthorized',
      message: 'Unauthorized',
      path: '/base/category/list',
    });
  },

  'GET  /api/login/captcha': getFakeCaptcha,
};
