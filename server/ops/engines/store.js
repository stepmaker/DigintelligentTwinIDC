/**
 * 指标存储门面（P2-1）
 *
 * 通过 OPS_METRIC_STORE 在 MySQL 与 VictoriaMetrics 之间切换：
 *   - mysql（默认）：engines/metric-store.js，保持既有口径；
 *   - vm：engines/vm-metric-store.js，写入 PG remote_write，查询失败自动降级 MySQL。
 *
 * 业务模块只依赖本文件，避免把存储分支散落在调度器与路由里。
 */
const { getOpsConfig } = require('../config');

function resolveStoreName() {
  const store = String(getOpsConfig().metric.store || 'mysql').toLowerCase();
  return store === 'vm' ? 'vm' : 'mysql';
}

function getStore(name = resolveStoreName()) {
  return name === 'vm'
    ? require('./vm-metric-store')
    : require('./metric-store');
}

function writeBatch(points, options) {
  return getStore().writeBatch(points, options);
}

function aggregateRollup() {
  return getStore().aggregateRollup();
}

function queryMetrics(params) {
  return getStore().queryMetrics(params);
}

function latestValues(params) {
  return getStore().latestValues(params);
}

module.exports = {
  resolveStoreName,
  getStore,
  writeBatch,
  aggregateRollup,
  queryMetrics,
  latestValues,
};
