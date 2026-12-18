import { DeploymentUnitOutlined, LinkOutlined } from '@ant-design/icons';
import type { Settings as LayoutSettings } from '@ant-design/pro-components';
import { SettingDrawer } from '@ant-design/pro-components';
import type { RequestConfig, RunTimeLayoutConfig } from '@umijs/max';
import { history, Link } from '@umijs/max';
import React from 'react';
import {
  AvatarDropdown,
  AvatarName,
  Footer,
  Question,
} from '@/components';
import { currentUser as queryCurrentUser } from '@/services/ant-design-pro/api';
import { checkAlgoEnabled } from '@/services/algo/health';
import { checkTechEnabled } from '@/services/tech/client';
import { getHiddenMenuPaths, resolvePermissions } from '@/services/admin/rbac';
import { getUserAvatar } from '@/services/admin/profile';
import { loadMenuVisibility } from '@/services/admin/menuVisibility';
import { setAuditOperator } from '@/services/admin/audit';
import defaultSettings from '../config/defaultSettings';
import { errorConfig } from './requestErrorConfig';
import '@ant-design/v5-patch-for-react-19';

const isDev = process.env.NODE_ENV === 'development';
const loginPath = '/user/login';

// 交付语言固定中文：忽略浏览器语言与历史选择，避免菜单回落成英文
// 历史版本曾允许切换 English，浏览器里可能残留 umi_locale=en-US，这里直接归一化
if (typeof window !== 'undefined') {
  const LOCALE_KEY = 'umi_locale';
  const RESET_FLAG = 'umi_locale_reset';
  const stored = window.localStorage.getItem(LOCALE_KEY);
  if (stored && stored !== 'zh-CN' && !window.sessionStorage.getItem(RESET_FLAG)) {
    window.localStorage.setItem(LOCALE_KEY, 'zh-CN');
    window.sessionStorage.setItem(RESET_FLAG, '1');
    window.location.reload();
  }
}

/** 递归过滤被“菜单管理”按角色隐藏的菜单项 */
const pruneMenus = (items: any[], role?: string): any[] => {
  const hidden = new Set(getHiddenMenuPaths(role));
  return items
    .filter((item) => !item?.path || !hidden.has(item.path))
    .map((item) =>
      item?.children?.length
        ? { ...item, children: pruneMenus(item.children, role) }
        : item,
    );
};

/** “数字运维”模块包含的子模块路径（从“智慧运维”划出，页面路径保持不变） */
const DIGITAL_OPS_PATHS = new Set([
  '/ops/overview',
  '/ops/collect',
  '/ops/alert',
  '/ops/device',
  '/ops/donghuan',
  '/ops/storage',
  '/ops/network',
  '/ops/security',
  '/ops/compute',
  '/ops/report',
]);

/**
 * 将“智慧运维”中的数字运维子模块拆分为同级的一级菜单。
 * 仅调整左侧菜单归属，不改变路由与页面路径，功能与性能保持不变。
 */
const splitDigitalOpsMenu = (items: any[]): any[] => {
  const opsIndex = items.findIndex((item) => item?.path === '/ops');
  if (opsIndex < 0) return items;
  const ops = items[opsIndex];
  const children = Array.isArray(ops?.children) ? ops.children : [];
  const moved = children.filter(
    (child: any) => child?.path && DIGITAL_OPS_PATHS.has(child.path),
  );
  if (moved.length === 0) return items;
  const rest = children.filter((child: any) => !moved.includes(child));
  const next = items.slice();
  next[opsIndex] = { ...ops, children: rest };
  next.splice(opsIndex, 0, {
    path: '/digital-ops',
    key: '/digital-ops',
    name: '数字运维',
    locale: false,
    icon: <DeploymentUnitOutlined />,
    children: moved,
  });
  return next;
};

/**
 * @see https://umijs.org/docs/api/runtime-config#getinitialstate
 * */
export async function getInitialState(): Promise<{
  settings?: Partial<LayoutSettings>;
  currentUser?: API.CurrentUser;
  loading?: boolean;
  algoEnabled?: boolean;
  techEnabled?: boolean;
  fetchUserInfo?: () => Promise<API.CurrentUser | undefined>;
}> {
  const fetchUserInfo = async () => {
    try {
      const msg = await queryCurrentUser({
        skipErrorHandler: true,
      });
      // 用户资料 / 角色由后端返回；权限矩阵仍取本地角色配置（系统管理 → 角色管理）
      const merged = {
        ...msg.data,
        access: msg.data.role,
        permissions: resolvePermissions(msg.data.role),
      };
      // 菜单显隐配置由后端持久化，登录后加载到内存供左侧导航裁剪
      await loadMenuVisibility();
      // 个人中心上传的头像优先（本地持久化），否则回退到默认 logo
      const customAvatar = getUserAvatar(merged.username);
      // 审计日志操作人
      setAuditOperator(merged.username || merged.name || 'system');
      return {
        ...merged,
        avatar: customAvatar || merged.avatar || '/logo.png',
      };
    } catch (_error) {
      history.push(loginPath);
    }
    return undefined;
  };
  // 如果不是登录页面，执行
  const { location } = history;
  if (
    ![loginPath, '/user/register', '/user/register-result'].includes(
      location.pathname,
    )
  ) {
    const currentUser = await fetchUserInfo();
    const [algoEnabled, techEnabled] = await Promise.all([
      checkAlgoEnabled(),
      checkTechEnabled(),
    ]);
    return {
      fetchUserInfo,
      currentUser,
      algoEnabled,
      techEnabled,
      settings: defaultSettings as Partial<LayoutSettings>,
    };
  }
  return {
    fetchUserInfo,
    settings: defaultSettings as Partial<LayoutSettings>,
  };
}

// ProLayout 支持的api https://procomponents.ant.design/components/layout
export const layout: RunTimeLayoutConfig = ({
  initialState,
  setInitialState,
}) => {
  return {
    actionsRender: () => [<Question key="doc" />],
    avatarProps: {
      // 离线部署：不使用 ProLayout 默认的 CDN 头像
      src: initialState?.currentUser?.avatar || '/logo.png',
      title: <AvatarName />,
      render: (_, avatarChildren) => {
        return <AvatarDropdown>{avatarChildren}</AvatarDropdown>;
      },
    },
    // 菜单管理中按当前用户角色配置的“隐藏”状态在前端生效
    // 同时将“数字运维”子模块从“智慧运维”中拆分为同级一级菜单
    // ALGO_ENABLED / TECH_ENABLED=false 时在对应菜单上直接提示未启用
    menuDataRender: (menuData) =>
      pruneMenus(
        splitDigitalOpsMenu(menuData),
        initialState?.currentUser?.role,
      ).map((item) => {
        if (item?.path === '/algorithm' && initialState?.algoEnabled === false) {
          return { ...item, name: '算法治理（未启用）', locale: false };
        }
        if (item?.path === '/tech' && initialState?.techEnabled === false) {
          return { ...item, name: '技术治理（未启用）', locale: false };
        }
        return item;
      }),
    // 顶部品牌区：主标题与“（运维场景化-数据治理/算法治理/技术治理-应用研究平台）”上下两行排版
    headerTitleRender: (logo) => (
      <div style={{ display: 'flex', alignItems: 'center' }}>
        {logo}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            marginInlineStart: 8,
            lineHeight: 1.25,
          }}
        >
          <span style={{ fontSize: 17, fontWeight: 600 }}>
            AI数字孪生数据中心
          </span>
          <span style={{ fontSize: 12, color: 'rgba(0, 0, 0, 0.45)' }}>
            （运维场景化-数据治理/算法治理/技术治理-应用研究平台）
          </span>
        </div>
      </div>
    ),
    footerRender: () => <Footer />,
    onPageChange: () => {
      const { location } = history;
      // 如果没有登录，重定向到 login
      if (!initialState?.currentUser && location.pathname !== loginPath) {
        history.push(loginPath);
      }
    },
    bgLayoutImgList: [],
    links: isDev
      ? [
        <Link key="openapi" to="/umi/plugin/openapi" target="_blank">
          <LinkOutlined />
          <span>OpenAPI 文档</span>
        </Link>,
      ]
      : [],
    menuHeaderRender: undefined,
    // 自定义 403 页面
    // unAccessible: <div>unAccessible</div>,
    // 增加一个 loading 的状态
    childrenRender: (children) => {
      // if (initialState?.loading) return <PageLoading />;
      return (
        <>
          {children}
          {isDev && (
            <SettingDrawer
              disableUrlParams
              enableDarkTheme
              settings={initialState?.settings}
              onSettingChange={(settings) => {
                setInitialState((preInitialState) => ({
                  ...preInitialState,
                  settings,
                }));
              }}
            />
          )}
        </>
      );
    },
    ...initialState?.settings,
  };
};

/**
 * @name request 配置，可以配置错误处理
 * 它基于 axios 和 ahooks 的 useRequest 提供了一套统一的网络请求和错误处理方案。
 * @doc https://umijs.org/docs/max/request#配置
 */
export const request: RequestConfig = {
  baseURL: '',
  ...errorConfig,
};
