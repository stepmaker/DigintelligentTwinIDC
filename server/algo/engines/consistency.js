/**
 * 算法治理一致性机检引擎（方案 9.6 C1–C10）
 *
 * 约定：
 *   - 分阶段实现：未实现项固定返回 not_ready，禁止默认返回 pass；
 *   - 查询函数可注入，便于单元测试不依赖 MySQL；
 *   - 每项返回失败条数与证据摘要，供页面与离线自检脚本共同使用。
 */
const { query } = require('../db');
const { countLineageIssues } = require('./lineage');

const CONSISTENCY_META = [
  {
    code: 'C1',
    name: '算法扩展指向的模型存在且未删除',
    phase: 'A0',
    suggestion: '检查 algo_asset.model_id 是否指向已删除模型；可重跑 021_algo_seed_asset_from_ops 回填缺失扩展',
  },
  {
    code: 'C2',
    name: '算法编码与模型编码一致',
    phase: 'A0',
    suggestion: '将 algo_asset.algo_code 修正为与 ops_model.model_code 完全一致',
  },
  {
    code: 'C3',
    name: '已发布版本存在有效审批与通过门禁',
    phase: 'A2',
    suggestion: '重跑门禁并提交双人复核；或先将该版本回退为非发布状态，避免无审批在营',
  },
  {
    code: 'C4',
    name: '同一模型同时仅一个全量版本',
    phase: 'A3',
    suggestion: '对多余 active 发布执行回滚或下线，保证同一模型仅一条全量通道',
  },
  {
    code: 'C5',
    name: '门禁记录的数据集校验和与数据集一致',
    phase: 'A2',
    suggestion: '重新冻结并核对数据集 checksum，然后重跑门禁使记录与台账一致',
  },
  {
    code: 'C6',
    name: '数据集划分无跨角色重复样本',
    phase: 'A3',
    suggestion: '清理同时出现在 train/valid/test 的样本，重新执行数据划分',
  },
  {
    code: 'C7',
    name: '一级风险算法均留存可解释归因',
    phase: 'A3',
    suggestion: '在「可解释归因」页为一级风险算法提交 Top-N 归因后再提升为全量',
  },
  {
    code: 'C8',
    name: '自动执行算法均具备有效自治认证',
    phase: 'A3',
    suggestion: '先完成场景自治认证（A2 及以上），或将执行模式降级为 assist/shadow',
  },
  {
    code: 'C9',
    name: '血缘节点类型合法且可映射',
    phase: 'A5',
    suggestion: '执行 025 血缘回填或资产详情“重新上报血缘”，并清理非法节点类型/孤儿边',
  },
  {
    code: 'C10',
    name: '发布记录引用的灰度规则存在',
    phase: 'A3',
    suggestion: '为发布记录补建灰度规则，或重新选择有效灰度规则后再发布',
  },
];

/** 演示数据过滤：与平台既有 demo 前缀口径保持一致 */
function demoClause(column, includeDemo) {
  if (includeDemo) return '';
  return ` AND LEFT(${column}, 5) <> 'demo_' AND LEFT(${column}, 5) <> 'demo-'`;
}

async function checkOrphanAssets(queryFn, includeDemo) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM algo_asset a
       LEFT JOIN ops_model m ON m.id = a.model_id AND m.deleted = 0
      WHERE a.deleted = 0 AND m.id IS NULL${demoClause('a.algo_code', includeDemo)}`,
  );
  return Number(rows[0]?.total || 0);
}

async function checkCodeMismatch(queryFn, includeDemo) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM algo_asset a
       JOIN ops_model m ON m.id = a.model_id AND m.deleted = 0
      WHERE a.deleted = 0 AND a.algo_code <> m.model_code${demoClause('a.algo_code', includeDemo)}`,
  );
  return Number(rows[0]?.total || 0);
}

/**
 * C3：已发布版本必须同时具备「通过的未过期门禁」与「已通过且未过期的审批」
 * 审批必须指向同一模型版本的门禁记录，避免复用其它版本的通过结果。
 */
async function checkPublishedWithoutApproval(queryFn, includeDemo) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM algo_asset a
       JOIN ops_model m ON m.id = a.model_id AND m.deleted = 0
      WHERE a.deleted = 0 AND a.lifecycle_status = 'published'
        AND NOT EXISTS (
          SELECT 1
            FROM algo_approval ap
            JOIN algo_gate_run gr ON gr.id = ap.gate_run_id AND gr.deleted = 0
           WHERE ap.deleted = 0
             AND ap.model_id = a.model_id
             AND ap.conclusion = 'approved'
             AND ap.expire_at >= NOW()
             AND ap.model_version = m.version
             AND gr.result = 'pass'
             AND gr.model_version = m.version
        )${demoClause('a.algo_code', includeDemo)}`,
  );
  return Number(rows[0]?.total || 0);
}

/** C5：门禁记录的数据集校验和必须与数据集台账一致（含数据集已删除） */
async function checkGateDatasetChecksum(queryFn, includeDemo) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM algo_gate_run gr
       JOIN ops_model m ON m.id = gr.model_id AND m.deleted = 0
       LEFT JOIN ops_scene_dataset d ON d.id = gr.dataset_id AND d.deleted = 0
      WHERE gr.deleted = 0
        AND gr.dataset_id IS NOT NULL
        AND (
          d.id IS NULL
          OR (
            d.checksum IS NOT NULL
            AND (
              gr.dataset_checksum IS NULL
              OR LOWER(gr.dataset_checksum) <> LOWER(d.checksum)
            )
          )
        )${demoClause('m.model_code', includeDemo)}`,
  );
  return Number(rows[0]?.total || 0);
}

/** C4：同一模型同时仅一条 active 发布 */
async function checkMultipleActiveReleases(queryFn, includeDemo) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total FROM (
       SELECT r.model_id
         FROM algo_release r
         JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
        WHERE r.deleted = 0 AND r.channel = 'active' AND r.ended_at IS NULL
          ${demoClause('m.model_code', includeDemo)}
        GROUP BY r.model_id HAVING COUNT(*) > 1
     ) t`,
  );
  return Number(rows[0]?.total || 0);
}

/** C6：训练/验证/测试划分无跨角色重复样本 */
async function checkSplitLeakage(queryFn, includeDemo) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total FROM (
       SELECT dataset_id, sample_key
         FROM algo_dataset_split
        GROUP BY dataset_id, sample_key
       HAVING COUNT(*) > 1
     ) t`,
  );
  return Number(rows[0]?.total || 0);
}

/** C7：一级风险算法在 active 通道发布前必须留存可解释归因 */
async function checkActiveWithoutExplain(queryFn, includeDemo) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM algo_release r
       JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
       JOIN algo_asset a ON a.model_id = r.model_id AND a.deleted = 0
      WHERE r.deleted = 0 AND r.channel = 'active' AND r.ended_at IS NULL
        AND a.risk_level = 1
        AND NOT EXISTS (
          SELECT 1 FROM algo_explain e
           WHERE e.model_id = r.model_id AND e.model_version = r.model_version AND e.deleted = 0
        )${demoClause('m.model_code', includeDemo)}`,
  );
  return Number(rows[0]?.total || 0);
}

/** C8：auto 执行模式的算法，必须具备有效自治认证 */
async function checkAutoWithoutAutonomy(queryFn, includeDemo) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM algo_release r
       JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
       JOIN algo_asset a ON a.model_id = r.model_id AND a.deleted = 0
       JOIN ops_scene s ON s.scene_code = m.scene_code AND s.deleted = 0
      WHERE r.deleted = 0 AND r.channel = 'active' AND r.ended_at IS NULL
        AND a.exec_mode = 'auto'
        AND NOT EXISTS (
          SELECT 1 FROM ops_autonomy_cert c
           WHERE c.scene_code = s.scene_code AND c.deleted = 0
             AND c.status = 'approved'
             AND c.level IN ('A2', 'A3', 'A4')
        )${demoClause('m.model_code', includeDemo)}`,
  );
  return Number(rows[0]?.total || 0);
}

/** C10：发布记录引用的灰度规则必须存在且未删除 */
async function checkReleaseOrphanGrayRule(queryFn, includeDemo) {
  const rows = await queryFn(
    `SELECT COUNT(*) AS total
       FROM algo_release r
       JOIN ops_model m ON m.id = r.model_id AND m.deleted = 0
       LEFT JOIN ops_gray_rule g ON g.id = r.gray_rule_id AND g.deleted = 0
      WHERE r.deleted = 0
        AND r.gray_rule_id IS NOT NULL AND r.gray_rule_id > 0
        AND g.id IS NULL${demoClause('m.model_code', includeDemo)}`,
  );
  return Number(rows[0]?.total || 0);
}

function buildItem(meta, status, failureCount = 0, detail = null, evidence = null) {
  return {
    code: meta.code,
    name: meta.name,
    phase: meta.phase,
    status,
    failureCount,
    detail,
    suggestion: status === 'pass' ? null : meta.suggestion || null,
    evidence: evidence || { failureCount },
  };
}

function summarize(items) {
  const summary = { total: items.length, pass: 0, fail: 0, notReady: 0 };
  for (const item of items) {
    if (item.status === 'pass') summary.pass += 1;
    else if (item.status === 'fail') summary.fail += 1;
    else summary.notReady += 1;
  }
  summary.ok = summary.fail === 0 && summary.notReady === 0;
  return summary;
}

/**
 * 执行一致性检查
 * @param {object} options
 * @param {Function} [options.queryFn] 查询函数（默认运维库连接池）
 * @param {boolean} [options.includeDemo] 是否包含演示数据
 */
async function runConsistencyCheck(options = {}) {
  const queryFn = options.queryFn || query;
  const includeDemo = Boolean(options.includeDemo);

  const items = [];
  for (const meta of CONSISTENCY_META) {
    if (meta.code === 'C1') {
      const failures = await checkOrphanAssets(queryFn, includeDemo);
      items.push(
        failures > 0
          ? buildItem(meta, 'fail', failures, `${failures} 条算法扩展找不到对应模型`)
          : buildItem(meta, 'pass'),
      );
      continue;
    }
    if (meta.code === 'C2') {
      const failures = await checkCodeMismatch(queryFn, includeDemo);
      items.push(
        failures > 0
          ? buildItem(meta, 'fail', failures, `${failures} 条算法编码与模型编码不一致`)
          : buildItem(meta, 'pass'),
      );
      continue;
    }
    if (meta.code === 'C3') {
      const failures = await checkPublishedWithoutApproval(queryFn, includeDemo);
      items.push(
        failures > 0
          ? buildItem(meta, 'fail', failures, `${failures} 个已发布版本缺少有效审批或通过门禁`)
          : buildItem(meta, 'pass'),
      );
      continue;
    }
    if (meta.code === 'C5') {
      const failures = await checkGateDatasetChecksum(queryFn, includeDemo);
      items.push(
        failures > 0
          ? buildItem(meta, 'fail', failures, `${failures} 条门禁记录的 dataset checksum 与台账不一致`)
          : buildItem(meta, 'pass'),
      );
      continue;
    }
    if (meta.code === 'C4') {
      const failures = await checkMultipleActiveReleases(queryFn, includeDemo);
      items.push(
        failures > 0
          ? buildItem(meta, 'fail', failures, `${failures} 个模型同时有多条 active 发布`)
          : buildItem(meta, 'pass'),
      );
      continue;
    }
    if (meta.code === 'C6') {
      const failures = await checkSplitLeakage(queryFn, includeDemo);
      items.push(
        failures > 0
          ? buildItem(meta, 'fail', failures, `${failures} 个样本同时出现在多个 split_role`)
          : buildItem(meta, 'pass'),
      );
      continue;
    }
    if (meta.code === 'C7') {
      const failures = await checkActiveWithoutExplain(queryFn, includeDemo);
      items.push(
        failures > 0
          ? buildItem(meta, 'fail', failures, `${failures} 条一级风险 active 发布缺少可解释归因`)
          : buildItem(meta, 'pass'),
      );
      continue;
    }
    if (meta.code === 'C8') {
      const failures = await checkAutoWithoutAutonomy(queryFn, includeDemo);
      items.push(
        failures > 0
          ? buildItem(meta, 'fail', failures, `${failures} 条 auto 模式 active 发布缺少有效自治认证`)
          : buildItem(meta, 'pass'),
      );
      continue;
    }
    if (meta.code === 'C10') {
      const failures = await checkReleaseOrphanGrayRule(queryFn, includeDemo);
      items.push(
        failures > 0
          ? buildItem(meta, 'fail', failures, `${failures} 条发布记录引用的灰度规则不存在或已删除`)
          : buildItem(meta, 'pass'),
      );
      continue;
    }
    if (meta.code === 'C9') {
      const issues = await countLineageIssues(queryFn);
      const detail = issues.totalIssues > 0
        ? `非法类型边 ${issues.invalidTypeEdges} 条，孤儿边 ${issues.orphanEdges} 条${
          issues.byType.length > 0
            ? `（${issues.byType.map((item) => `${item.nodeType}:${item.unmappedEdges}`).join('，')}）`
            : ''
        }`
        : null;
      items.push(
        issues.totalIssues > 0
          ? buildItem(meta, 'fail', issues.totalIssues, detail, issues)
          : buildItem(meta, 'pass', 0, null, issues),
      );
      continue;
    }
    items.push(buildItem(meta, 'not_ready', 0, `计划在 ${meta.phase} 阶段实现`));
  }

  return {
    items,
    summary: summarize(items),
    checkedAt: new Date().toISOString(),
  };
}

module.exports = {
  CONSISTENCY_META,
  runConsistencyCheck,
  summarize,
  demoClause,
  checkPublishedWithoutApproval,
  checkGateDatasetChecksum,
  checkMultipleActiveReleases,
  checkSplitLeakage,
  checkActiveWithoutExplain,
  checkAutoWithoutAutonomy,
  checkReleaseOrphanGrayRule,
};
