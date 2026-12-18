/**
 * 技术治理一致性机检引擎（方案 11：T1–T12）
 *
 * 约定：
 *   - T1–T12 已全部落地；无可用证据时返回 fail 而不是 not_ready；
 *   - 查询函数可注入，便于单元测试不依赖 MySQL；
 *   - 每项返回失败条数与证据摘要，供页面与离线自检脚本共同使用；
 *   - 任何查询异常都不得返回 pass，统一记为 fail 并附错误信息。
 */
const { formatNow } = require('../../ops/common/utils');
const { query, getGovernanceSchema } = require('../db');
const { countDependencyIssues } = require('./dependency');

const CONSISTENCY_META = [
  {
    code: 'T1',
    name: '技术资产引用的设备/数据资产存在且未删除',
    phase: 'T1',
    suggestion: '修正映射或清理孤儿引用后再登记',
  },  {
    code: 'T2',
    name: '同一环境同一资产仅一条生效基线',
    phase: 'T4',
    suggestion: '合并重复基线并留变更单',
  },
  {
    code: 'T3',
    name: '生产在用版本均在基线内',
    phase: 'T4',
    suggestion: '补提交变更单或回退至基线版本',
  },
  {
    code: 'T4',
    name: '制品摘要与 SBOM 记录摘要一致',
    phase: 'T3',
    suggestion: '重新导入匹配批次的 SBOM',
  },
  {
    code: 'T5',
    name: '高危/严重漏洞未闭环的版本不在生产基线',
    phase: 'T3',
    suggestion: '处置漏洞或移出基线',
  },
  {
    code: 'T6',
    name: '许可证黑名单组件不在基线',
    phase: 'T3',
    suggestion: '替换组件或申请例外',
  },
  {
    code: 'T7',
    name: '生产变更均关联有效审批与工单号',
    phase: 'T4',
    suggestion: '补审批或回滚',
  },
  {
    code: 'T8',
    name: '技术依赖节点类型合法、孤儿边为 0',
    phase: 'T1',
    suggestion: '重新上报依赖或清理脏边',
  },
  {
    code: 'T9',
    name: '信创证据校验和完整',
    phase: 'T4',
    suggestion: '补充报告并登记校验和',
  },
  {
    code: 'T10',
    name: '技术治理写操作审计完整率 100%',
    phase: 'T4',
    suggestion: '排查未走统一中间件的写接口',
  },
  {
    code: 'T11',
    name: '准入门禁启用规则数 = 9 条',
    phase: 'T2',
    suggestion: '补 027_tech_gate_rules 种子脚本后重启',
  },
  {
    code: 'T12',
    name: 'deny 许可证策略已存在',
    phase: 'T2',
    suggestion: '补 028_tech_license_rules 种子脚本后重启',
  },
];

const META_BY_CODE = new Map(CONSISTENCY_META.map((meta) => [meta.code, meta]));

function buildItem(meta, status, failureCount = 0, detail = null, evidence = null) {
  return {
    code: meta.code,
    name: meta.name,
    phase: meta.phase,
    status,
    failureCount,
    detail,
    suggestion: status === 'pass' ? null : meta.suggestion,
    evidence: evidence || { failureCount },
  };
}

function summarize(items = []) {
  const summary = {
    total: items.length,
    pass: 0,
    fail: 0,
    notReady: 0,
    ok: false,
  };
  for (const item of items) {
    if (item.status === 'pass') summary.pass += 1;
    else if (item.status === 'fail') summary.fail += 1;
    else if (item.status === 'not_ready') summary.notReady += 1;
  }
  summary.ok = summary.total > 0 && summary.pass === summary.total;
  return summary;
}

function sanitizeSchema(value) {
  return String(value || 'itop_dg').replace(/[^0-9A-Za-z_]/g, '') || 'itop_dg';
}

/**
 * T1：tech_asset 的 dg_asset_id / ops_device_id 映射必须存在且 deleted=0。
 */
async function checkAssetMappings(queryFn = query) {
  const schema = sanitizeSchema(getGovernanceSchema());
  const dgRows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM tech_asset a
       LEFT JOIN \`${schema}\`.dg_asset d ON d.id = a.dg_asset_id AND d.deleted = 0
      WHERE a.deleted = 0 AND a.dg_asset_id IS NOT NULL AND d.id IS NULL`,
  );
  const deviceRows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM tech_asset a
       LEFT JOIN ops_asset_ref d ON d.id = a.ops_device_id AND d.deleted = 0
      WHERE a.deleted = 0 AND a.ops_device_id IS NOT NULL AND d.id IS NULL`,
  );
  const dgAssetOrphans = Number(dgRows[0]?.total || 0);
  const opsDeviceOrphans = Number(deviceRows[0]?.total || 0);
  const failureCount = dgAssetOrphans + opsDeviceOrphans;
  return {
    status: failureCount === 0 ? 'pass' : 'fail',
    failureCount,
    detail:
      failureCount === 0
        ? '资产映射全部有效（dg_asset / ops_device 均存在且未删除）'
        : `${failureCount} 个资产映射失效：dg_asset ${dgAssetOrphans} 个，ops_asset_ref ${opsDeviceOrphans} 个`,
    evidence: { dgAssetOrphans, opsDeviceOrphans, failureCount },
  };
}

/**
 * T8：dg_lineage 中 tech-dependency 边类型合法、component 节点均可映射 tech_asset_version。
 */
async function checkDependencyEdges(queryFn = query) {
  const issues = await countDependencyIssues(queryFn);
  return {
    status: issues.totalIssues === 0 ? 'pass' : 'fail',
    failureCount: issues.totalIssues,
    detail:
      issues.totalIssues === 0
        ? '依赖边节点类型合法，孤儿边为 0'
        : `依赖边异常 ${issues.totalIssues} 条：非法类型 ${issues.invalidTypeEdges} 条，孤儿边 ${issues.orphanEdges} 条`,
    evidence: issues,
  };
}

/**
 * T11：tech_gate_rule 启用规则数 = 9 条。
 */
async function checkGateRuleCount(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total FROM tech_gate_rule WHERE enabled = 1`,
  );
  const total = Number(rows[0]?.total || 0);
  const expected = 9;
  return {
    status: total === expected ? 'pass' : 'fail',
    failureCount: total === expected ? 0 : Math.abs(total - expected),
    detail:
      total === expected
        ? `启用门禁规则 ${expected} 条`
        : `启用门禁规则 ${total} 条，期望 ${expected} 条`,
    evidence: { actual: total, expected },
  };
}

/**
 * T12：tech_license_rule 中存在 deny policy。
 */
async function checkDenyLicenseExists(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total FROM tech_license_rule WHERE policy = 'deny'`,
  );
  const total = Number(rows[0]?.total || 0);
  return {
    status: total > 0 ? 'pass' : 'fail',
    failureCount: total > 0 ? 0 : 1,
    detail:
      total > 0
        ? `deny 许可证策略 ${total} 条`
        : 'deny 许可证策略不存在（种子 028 未执行）',
    evidence: { denyCount: total },
  };
}

/**
 * T4：制品摘要与 SBOM 记录摘要一致。
 * 统计已导入扫描批次中 target_digest 未匹配任何版本 image_digest / 制品 sha256 的条数。
 */
async function checkSbomDigestMatch(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM tech_scan s
      WHERE s.deleted = 0 AND s.target_digest IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM tech_asset_version v
           WHERE v.image_digest = s.target_digest
              OR EXISTS (SELECT 1 FROM tech_artifact a
                          WHERE a.asset_version_id = v.id AND a.sha256 = s.target_digest)
        )`,
  );
  const mismatch = Number(rows[0]?.total || 0);
  return {
    status: mismatch === 0 ? 'pass' : 'fail',
    failureCount: mismatch,
    detail:
      mismatch === 0
        ? '扫描批次摘要均与制品/版本摘要一致'
        : `${mismatch} 个扫描批次的 target_digest 未匹配任何制品摘要`,
    evidence: { mismatchScans: mismatch },
  };
}

/**
 * T5：高危/严重漏洞未闭环的版本不在生产基线。
 * 统计生产基线中资产存在未闭环（open/mitigating）critical/high 漏洞的基线数。
 */
async function checkHighRiskVulnInBaseline(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(DISTINCT b.id) AS total
       FROM tech_baseline b
      WHERE b.environment = 'prod'
        AND EXISTS (
          SELECT 1 FROM tech_vulnerability v
           WHERE v.asset_id = b.asset_id AND v.deleted = 0
             AND v.severity IN ('critical','high')
             AND v.status IN ('open','mitigating')
        )`,
  );
  const bad = Number(rows[0]?.total || 0);
  return {
    status: bad === 0 ? 'pass' : 'fail',
    failureCount: bad,
    detail:
      bad === 0
        ? '生产基线无未闭环高危/严重漏洞'
        : `${bad} 条生产基线存在未闭环高危/严重漏洞`,
    evidence: { affectedBaselines: bad },
  };
}

/**
 * T6：许可证黑名单组件不在基线。
 * 统计生产基线中资产主许可证策略为 deny 的基线数。
 */
async function checkDenyLicenseInBaseline(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(DISTINCT b.id) AS total
       FROM tech_baseline b
       JOIN tech_asset a ON a.id = b.asset_id
       JOIN tech_license_rule r ON r.license_code = a.license_code
      WHERE b.environment = 'prod' AND a.deleted = 0 AND r.policy = 'deny'`,
  );
  const bad = Number(rows[0]?.total || 0);
  return {
    status: bad === 0 ? 'pass' : 'fail',
    failureCount: bad,
    detail:
      bad === 0
        ? '生产基线无 deny 许可证资产'
        : `${bad} 条生产基线涉及 deny 许可证资产`,
    evidence: { affectedBaselines: bad },
  };
}

/**
 * T2：同一环境同一资产仅一条生效基线。
 */
async function checkBaselineUnique(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total FROM (
       SELECT environment, asset_id
         FROM tech_baseline
        GROUP BY environment, asset_id
       HAVING COUNT(*) > 1
     ) t`,
  );
  const duplicates = Number(rows[0]?.total || 0);
  return {
    status: duplicates === 0 ? 'pass' : 'fail',
    failureCount: duplicates,
    detail:
      duplicates === 0
        ? '环境 × 资产基线唯一'
        : `${duplicates} 组环境×资产存在重复基线`,
    evidence: { duplicateGroups: duplicates },
  };
}

/**
 * T3：生产在用版本均在基线内。
 * 仅统计已进入 in_use 且登记了 current_version 的资产；无对应生产基线视为偏离。
 */
async function checkProdVersionInBaseline(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM tech_asset a
      WHERE a.deleted = 0
        AND a.lifecycle_status = 'in_use'
        AND a.current_version IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM tech_baseline b
           WHERE b.asset_id = a.id
             AND b.environment = 'prod'
             AND b.baseline_version = a.current_version
        )`,
  );
  const drift = Number(rows[0]?.total || 0);
  return {
    status: drift === 0 ? 'pass' : 'fail',
    failureCount: drift,
    detail:
      drift === 0
        ? '生产在用版本均在基线内'
        : `${drift} 个生产在用资产版本偏离基线`,
    evidence: { driftAssets: drift },
  };
}

/**
 * T7：生产变更均关联有效审批与工单号。
 * 只校验已执行（success / rolled_back）的生产变更，待审批变更不计入失败。
 */
async function checkProdChangeApproval(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM tech_change
      WHERE deleted = 0
        AND environment = 'prod'
        AND execute_status IN ('success', 'rolled_back')
        AND (
          approval_status <> 'approved'
          OR itop_ticket_id IS NULL
          OR itop_ticket_id = ''
        )`,
  );
  const bad = Number(rows[0]?.total || 0);
  return {
    status: bad === 0 ? 'pass' : 'fail',
    failureCount: bad,
    detail:
      bad === 0
        ? '已执行生产变更均具备审批与工单号'
        : `${bad} 条已执行生产变更缺审批或工单号`,
    evidence: { missingTicketChanges: bad },
  };
}

/**
 * T9：信创证据校验和完整。
 * 声明 adapted / partial 的记录必须提供 64 位十六进制校验和，否则证据无效。
 */
async function checkXinchuangEvidence(queryFn = query) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM tech_xinchuang
      WHERE deleted = 0
        AND status IN ('adapted', 'partial')
        AND (
          evidence_checksum IS NULL
          OR evidence_checksum = ''
          OR evidence_checksum NOT REGEXP '^[0-9a-fA-F]{64}$'
        )`,
  );
  const missing = Number(rows[0]?.total || 0);
  return {
    status: missing === 0 ? 'pass' : 'fail',
    failureCount: missing,
    detail:
      missing === 0
        ? '信创适配证据校验和完整'
        : `${missing} 条信创适配记录缺有效证据校验和`,
    evidence: { missingEvidence: missing },
  };
}

/** T10 逐表对齐：业务写记录的操作人须在同一日存在对应 tech-* 审计事件 */
const AUDIT_ALIGN_TABLES = [
  { table: 'tech_asset', resources: ['tech-assets'], deletedFilter: 'b.deleted = 0' },
  // 基线可能由变更执行写入，此时审计事件记在 tech-changes 下；该表无 deleted 列
  { table: 'tech_baseline', resources: ['tech-baselines', 'tech-changes'], deletedFilter: null },
  { table: 'tech_change', resources: ['tech-changes'], deletedFilter: 'b.deleted = 0' },
  { table: 'tech_exception', resources: ['tech-exceptions'], deletedFilter: 'b.deleted = 0' },
];

/**
 * T10：技术治理写操作审计完整率 100%。
 * 统计由真实操作人（非 system/import/seed 引导数据）创建、但同日同操作人无 tech-* 审计事件的业务记录数。
 */
async function checkWriteAuditCoverage(queryFn = query) {
  let missing = 0;
  const byTable = {};
  for (const item of AUDIT_ALIGN_TABLES) {
    const placeholders = item.resources.map(() => '?').join(', ');
    const deletedSql = item.deletedFilter ? `AND ${item.deletedFilter}` : '';
    // 表名与资源名均来自上方常量白名单，不接受外部输入
    // eslint-disable-next-line no-await-in-loop
    const rows = await queryFn(
      `SELECT COUNT(*) AS total
         FROM ${item.table} b
        WHERE b.create_by NOT IN ('system', 'import', 'seed')
          ${deletedSql}
          AND NOT EXISTS (
            SELECT 1 FROM ops_oper_log l
             WHERE l.resource IN (${placeholders})
               AND l.operator = b.create_by
               AND DATE(l.create_time) = DATE(b.create_time)
          )`,
      item.resources,
    );
    const count = Number(rows[0]?.total || 0);
    byTable[item.table] = count;
    missing += count;
  }
  return {
    status: missing === 0 ? 'pass' : 'fail',
    failureCount: missing,
    detail:
      missing === 0
        ? '技术治理写操作均已留痕'
        : `${missing} 条业务写记录缺少同日审计事件`,
    evidence: { missing, byTable },
  };
}

/** 已落地的检查器（T1–T12 全量） */
const IMPLEMENTED_CHECKS = {
  T1: checkAssetMappings,
  T2: checkBaselineUnique,
  T3: checkProdVersionInBaseline,
  T4: checkSbomDigestMatch,
  T5: checkHighRiskVulnInBaseline,
  T6: checkDenyLicenseInBaseline,
  T7: checkProdChangeApproval,
  T8: checkDependencyEdges,
  T9: checkXinchuangEvidence,
  T10: checkWriteAuditCoverage,
  T11: checkGateRuleCount,
  T12: checkDenyLicenseExists,
};

async function runCheck(code, queryFn) {
  const meta = META_BY_CODE.get(code);
  const checker = IMPLEMENTED_CHECKS[code];
  if (!checker) {
    return buildItem(meta, 'not_ready', 0, `计划在 ${meta.phase} 阶段实现`);
  }
  try {
    const result = await checker(queryFn);
    return buildItem(
      meta,
      result.status,
      result.failureCount,
      result.detail,
      result.evidence,
    );
  } catch (error) {
    return buildItem(meta, 'fail', 1, `检查执行失败：${error.message}`, {
      error: error.message,
    });
  }
}

/**
 * 执行机检
 *
 * @param {object} options
 * @param {Function} [options.queryFn] 注入查询函数（单元测试用）
 * @param {boolean} [options.includeDemo] 是否包含 DEMO-TECH- 演示数据
 */
async function runConsistencyCheck(options = {}) {
  const queryFn = options.queryFn || query;
  const items = [];
  for (const meta of CONSISTENCY_META) {
    items.push(await runCheck(meta.code, queryFn));
  }

  return {
    items,
    summary: summarize(items),
    checkedAt: formatNow(),
  };
}

module.exports = {
  CONSISTENCY_META,
  IMPLEMENTED_CHECKS,
  buildItem,
  summarize,
  checkAssetMappings,
  checkBaselineUnique,
  checkProdVersionInBaseline,
  checkSbomDigestMatch,
  checkHighRiskVulnInBaseline,
  checkDenyLicenseInBaseline,
  checkProdChangeApproval,
  checkDependencyEdges,
  checkXinchuangEvidence,
  checkWriteAuditCoverage,
  checkGateRuleCount,
  checkDenyLicenseExists,
  runConsistencyCheck,
};
