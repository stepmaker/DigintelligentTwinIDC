/**
 * @name 代理的配置
 * @see 在生产环境 代理是无法生效的，所以这里没有生产环境的配置
 * -------------------------------
 * The agent cannot take effect in the production environment
 * so there is no configuration of the production environment
 * For details, please see
 * https://pro.ant.design/docs/deploy
 *
 * @doc https://umijs.org/docs/guides/proxy
 */

// iTop 连接地址（从环境变量读取，禁止硬编码密钥）
const ITOP_BASE = process.env.ITOP_BASE_URL || 'http://localhost:8080';

// 注意：代理规则按声明顺序匹配，更具体的 /api/itop 必须放在 /api/ 之前
export default {
  // ========== dev 开发环境 ==========
  dev: {
    // 工单模块：iTop REST API 代理
    // 前端请求 /api/itop?version=1.3 → 转发到 iTop 的 /webservices/rest.php?version=1.3
    '/api/itop': {
      target: ITOP_BASE,
      changeOrigin: true,
      pathRewrite: { '^/api/itop': '/webservices/rest.php' },
    },
    '/api/': {
      target: 'http://127.0.0.1:8008',
      changeOrigin: true,
    },
  },

  // ========== test 测试环境 ==========
  test: {
    '/api/itop': {
      target: ITOP_BASE,
      changeOrigin: true,
      pathRewrite: { '^/api/itop': '/webservices/rest.php' },
    },
    '/api/': {
      target: 'https://proapi.azurewebsites.net',
      changeOrigin: true,
      pathRewrite: { '^': '' },
    },
  },

  // ========== pre 预发布环境 ==========
  pre: {
    '/api/itop': {
      target: ITOP_BASE,
      changeOrigin: true,
      pathRewrite: { '^/api/itop': '/webservices/rest.php' },
    },
    '/api/': {
      target: 'your pre url',
      changeOrigin: true,
      pathRewrite: { '^': '' },
    },
  },
};
