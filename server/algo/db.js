/**
 * 算法治理数据库访问层
 *
 * 与 ops_* 表同库（itop_ops），因此完全复用运维模块的连接池与事务封装，
 * 不新建 pool、不重复实现慢查询采样。
 */
const opsDb = require('../ops/db');

module.exports = {
  query: opsDb.query,
  withTransaction: opsDb.withOpsTransaction,
  checkAlgoDb: opsDb.checkOpsDb,
  getAlgoPool: opsDb.getOpsPool,
  getGovernanceSchema: opsDb.getGovernanceSchema,
};
