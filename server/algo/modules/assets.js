/**
 * 算法资产台账（方案 5.1 / A1-F1～F5）
 *
 *   GET    /assets                     分页列表（风险/状态/场景/关键字）
 *   POST   /assets                     为已存在的 ops_model 版本登记治理扩展
 *   GET    /assets/:algoCode           详情聚合（模型/包/门禁/审批/发布/评估/漂移/血缘）
 *   PUT    /assets/:algoCode           更新治理属性（字段白名单，禁止改 model_id/algo_code）
 *   POST   /assets/:algoCode/risk      风险定级变更（必填理由，风险收紧时自动下调执行模式）
 *   GET    /assets/:algoCode/lifecycle 生命周期时间线
 *
 * 约束：
 *   - ops_model 是唯一模型台账，本模块不保存模型/版本副本；
 *   - 演示数据默认排除，显式 includeDemo=1 才包含；
 *   - 写操作由 ops_oper_log 中间件留痕。
 */
const express = require('express');
const { query, getGovernanceSchema } = require('../db');
const { success, asyncHandler, OpsError } = require('../../ops/middleware/errors');
const { requireOpsPerm } = require('../../ops/middleware/auth');
const {
  paging,
  formatNow,
  ensure,
  parseId,
  toJsonOrNull,
  normalizeKeyword,
} = require('../../ops/common/utils');
const {
  RISK_LEVELS,
  EXEC_MODES,
  EXEC_MODE_RANK,
  EXEC_MODE_CEILING,
  LIFECYCLE_STATUS,
} = require('../constants');
const { kindFromModelType } = require('../engines/manifest');
const {
  assertTransition,
  nextStatuses,
} = require('../engines/state-machine');
const { parseIncludeDemo } = require('./overview');

const ALGO_CODE_PATTERN = /^[A-Za-z0-9_.-]{2,64}$/;
const COMMIT_SHA_PATTERN = /^[a-f0-9]{40}$/i;
const RISK_REASON_MAX = 512;

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function demoClause(column, includeDemo) {
  if (includeDemo) return '';
  return ` AND LEFT(${column}, 5) <> 'demo_' AND LEFT(${column}, 5) <> 'demo-'`;
}

function sanitizeSchemaName(value) {
  return String(value || 'itop_dg').replace(/[^A-Za-z0-9_]/g, '') || 'itop_dg';
}

function ensureExecModeAllowed(riskLevel, execMode) {
  const ceiling = EXEC_MODE_CEILING[riskLevel];
  ensure(Boolean(ceiling), '风险等级非法');
  ensure(
    EXEC_MODE_RANK[execMode] <= EXEC_MODE_RANK[ceiling],
    `风险等级 ${riskLevel} 的执行模式上限为 ${ceiling}`,
  );
}

function validateRiskLevel(value) {
  const level = Number(value);
  ensure(RISK_LEVELS.includes(level), 'riskLevel 必须为 1/2/3');
  return level;
}

const assetMapper = (row) => ({
  id: row.id,
  modelId: row.model_id,
  algoCode: row.algo_code,
  kind: row.kind,
  riskLevel: Number(row.risk_level),
  execMode: row.exec_mode,
  bizScene: row.biz_scene,
  assetScope: parseJson(row.asset_scope),
  ownerName: row.owner_name,
  ownerDept: row.owner_dept,
  repoUrl: row.repo_url,
  commitSha: row.commit_sha,
  envBaseline: row.env_baseline,
  tags: parseJson(row.tags),
  lifecycleStatus: row.lifecycle_status,
  createTime: row.create_time,
  updateTime: row.update_time,
  updateBy: row.update_by,
  modelName: row.model_name,
  sceneCode: row.scene_code,
  sceneName: row.scene_name,
  modelType: row.model_type,
  modelVersion: row.version,
  modelStatus: row.status,
  datasetId: row.dataset_id,
  description: row.description,
});

const ASSET_SELECT = `SELECT a.*, m.model_name, m.scene_code, m.model_type, m.version, m.status,
       m.dataset_id, m.description, m.feature_codes, s.scene_name
  FROM algo_asset a
  JOIN ops_model m ON m.id = a.model_id AND m.deleted = 0
  LEFT JOIN ops_scene s ON s.scene_code = m.scene_code AND s.deleted = 0`;

async function loadAssetRow(algoCode) {
  const rows = await query(`${ASSET_SELECT} WHERE a.deleted = 0 AND a.algo_code = ?`, [algoCode]);
  ensure(rows[0], '算法资产不存在，请先登记');
  return rows[0];
}

function buildLifecycleEvents(asset, extras) {
  const events = [];
  events.push({
    time: asset.create_time,
    type: 'asset',
    title: '资产登记',
    detail: `责任人 ${asset.owner_name}，初始风险等级 ${asset.risk_level}`,
    operator: asset.create_by,
  });
  for (const item of extras.packages) {
    events.push({
      time: item.create_time,
      type: 'package',
      title: `算法包登记 ${item.package_no}`,
      detail: `运行时 ${item.runtime_type}，校验状态 ${item.verify_status}`,
      operator: item.create_by,
    });
    if (item.verify_time) {
      events.push({
        time: item.verify_time,
        type: 'package',
        title: `算法包校验：${item.verify_status === 'verified' ? '通过' : '未通过'}`,
        detail: item.package_no,
        operator: item.update_by,
      });
    }
  }
  for (const item of extras.gateRuns) {
    events.push({
      time: item.executed_at,
      type: 'gate',
      title: `门禁执行：${item.result}`,
      detail: item.blocked_reasons || item.gate_run_no,
      operator: item.executed_by,
    });
  }
  for (const item of extras.approvals) {
    events.push({
      time: item.create_time,
      type: 'approval',
      title: `提交准入审批 ${item.approval_no}`,
      detail: `结论 ${item.conclusion}`,
      operator: item.create_by,
    });
  }
  for (const item of extras.releases) {
    events.push({
      time: item.started_at,
      type: 'release',
      title: `发布：${item.channel}`,
      detail: item.reason || item.release_no,
      operator: item.operator_name,
    });
  }
  return events
    .filter((event) => event.time)
    .sort((left, right) => String(right.time).localeCompare(String(left.time)));
}

function createAssetsRouter() {
  const router = express.Router();

  router.get(
    '/assets',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const { page, pageSize, offset } = paging(req, 20);
      const includeDemo = parseIncludeDemo(req.query.includeDemo);
      const where = ['a.deleted = 0'];
      const params = [];
      if (req.query.riskLevel) {
        where.push('a.risk_level = ?');
        params.push(validateRiskLevel(req.query.riskLevel));
      }
      if (req.query.lifecycleStatus) {
        ensure(
          LIFECYCLE_STATUS.includes(req.query.lifecycleStatus),
          'lifecycleStatus 非法',
        );
        where.push('a.lifecycle_status = ?');
        params.push(req.query.lifecycleStatus);
      }
      if (req.query.execMode) {
        ensure(EXEC_MODES.includes(req.query.execMode), 'execMode 非法');
        where.push('a.exec_mode = ?');
        params.push(req.query.execMode);
      }
      if (req.query.sceneCode) {
        where.push('m.scene_code = ?');
        params.push(req.query.sceneCode);
      }
      const keyword = normalizeKeyword(req.query.keyword);
      if (keyword) {
        where.push('(a.algo_code LIKE ? OR m.model_name LIKE ? OR a.owner_name LIKE ?)');
        params.push(keyword, keyword, keyword);
      }
      const clause = `${where.join(' AND ')}${demoClause('a.algo_code', includeDemo)}`;

      const [countRows, rows] = await Promise.all([
        query(
          `SELECT COUNT(*) AS total
             FROM algo_asset a
             JOIN ops_model m ON m.id = a.model_id AND m.deleted = 0
            WHERE ${clause}`,
          params,
        ),
        query(
          `${ASSET_SELECT} WHERE ${clause}
            ORDER BY a.risk_level ASC, a.update_time DESC, a.id DESC
            LIMIT ? OFFSET ?`,
          [...params, pageSize, offset],
        ),
      ]);

      success(
        res,
        {
          list: rows.map(assetMapper),
          total: Number(countRows[0]?.total || 0),
          page,
          pageSize,
        },
        req,
      );
    }),
  );

  router.post(
    '/assets',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const body = req.body || {};
      const modelId = parseId(body.modelId);
      const riskLevel = body.riskLevel === undefined ? 2 : validateRiskLevel(body.riskLevel);
      const execMode = body.execMode || 'assist';
      ensure(EXEC_MODES.includes(execMode), `execMode 必须为 ${EXEC_MODES.join('/')}`);
      ensureExecModeAllowed(riskLevel, execMode);
      if (body.tags !== undefined) {
        ensure(
          Array.isArray(body.tags) || (body.tags && typeof body.tags === 'object'),
          'tags 必须为数组或对象',
        );
      }

      const modelRows = await query(
        'SELECT * FROM ops_model WHERE id = ? AND deleted = 0',
        [modelId],
      );
      if (!modelRows[0]) {
        throw new OpsError('OPS-4042', '模型未在智慧运维登记，请先完成模型版本注册', 404);
      }
      const model = modelRows[0];
      const kind = kindFromModelType(model.model_type);
      ensure(kind, `模型类型 ${model.model_type} 无法映射算法类别`);

      const duplicated = await query(
        'SELECT id, algo_code FROM algo_asset WHERE deleted = 0 AND (model_id = ? OR algo_code = ?) LIMIT 1',
        [modelId, model.model_code],
      );
      if (duplicated[0]) {
        throw new OpsError(
          'OPS-4090',
          `算法已存在治理扩展：${duplicated[0].algo_code}`,
          409,
        );
      }

      const now = formatNow();
      const result = await query(
        `INSERT INTO algo_asset
           (model_id, algo_code, kind, risk_level, exec_mode, biz_scene, asset_scope,
            owner_name, owner_dept, repo_url, commit_sha, env_baseline, tags,
            lifecycle_status, create_time, update_time, create_by, update_by, deleted)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, 'draft', ?, ?, ?, ?, 0)`,
        [
          modelId,
          model.model_code,
          kind,
          riskLevel,
          execMode,
          body.bizScene || null,
          toJsonOrNull(body.assetScope),
          body.ownerName || model.owner_name,
          body.ownerDept || null,
          body.repoUrl || null,
          toJsonOrNull(body.tags),
          now,
          now,
          req.ctx.operator,
          req.ctx.operator,
        ],
      );
      success(res, { id: result.insertId, algoCode: model.model_code }, req);
    }),
  );

  router.get(
    '/assets/:algoCode',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const asset = await loadAssetRow(req.params.algoCode);
      const featureCodes = parseJson(asset.feature_codes) || [];
      const lineageIds = [
        asset.algo_code,
        String(asset.model_id),
        asset.version,
        ...featureCodes,
      ];
      if (asset.dataset_id) lineageIds.push(String(asset.dataset_id));

      const [
        packages,
        gateRuns,
        approvals,
        releases,
        evaluations,
        driftRows,
        modelFeatures,
        datasetRows,
        lineageRows,
      ] = await Promise.all([
        query(
          `SELECT * FROM algo_package
            WHERE model_id = ? AND deleted = 0
            ORDER BY id DESC`,
          [asset.model_id],
        ),
        query(
          `SELECT id, gate_run_no, model_version, result, blocked_reasons, executed_by, executed_at
             FROM algo_gate_run
            WHERE model_id = ? AND deleted = 0
            ORDER BY executed_at DESC, id DESC LIMIT 10`,
          [asset.model_id],
        ),
        query(
          `SELECT id, approval_no, conclusion, risk_level, itop_change_id, expire_at, create_time, create_by
             FROM algo_approval
            WHERE model_id = ? AND deleted = 0
            ORDER BY id DESC LIMIT 10`,
          [asset.model_id],
        ),
        query(
          `SELECT id, release_no, channel, model_version, package_no, started_at, ended_at, operator_name, reason
             FROM algo_release
            WHERE model_id = ? AND deleted = 0
            ORDER BY started_at DESC, id DESC LIMIT 10`,
          [asset.model_id],
        ),
        query(
          `SELECT id, eval_no, accuracy, recall, false_positive_rate, latency_ms, sample_count, evaluated_by, create_time
             FROM ops_model_eval
            WHERE model_id = ?
            ORDER BY create_time DESC, id DESC LIMIT 10`,
          [asset.model_id],
        ),
        query(
          `SELECT drift_no, status, drift_score, sample_count, window_start, window_end, computed_at
             FROM ops_model_drift
            WHERE deleted = 0 AND model_code = ? AND model_version = ?
            ORDER BY computed_at DESC, id DESC LIMIT 5`,
          [asset.algo_code, asset.version],
        ),
        featureCodes.length > 0
          ? query(
              `SELECT feature_code, feature_name, version, status, scene_code, feature_type
                 FROM ops_feature
                WHERE deleted = 0 AND feature_code IN (${featureCodes.map(() => '?').join(', ')})
                ORDER BY feature_code, version DESC`,
              featureCodes,
            )
          : Promise.resolve([]),
        asset.dataset_id
          ? query(
              `SELECT id, dataset_code, dataset_name, version, status, checksum, sample_count, positive_count, negative_count
                 FROM ops_scene_dataset
                WHERE id = ? AND deleted = 0`,
              [asset.dataset_id],
            )
          : Promise.resolve([]),
        lineageIds.length > 0
          ? query(
              `SELECT batch_id, job_type, upstream_type, upstream_id, downstream_type, downstream_id, create_time
                 FROM \`${sanitizeSchemaName(getGovernanceSchema())}\`.dg_lineage
                WHERE upstream_id IN (${lineageIds.map(() => '?').join(', ')})
                   OR downstream_id IN (${lineageIds.map(() => '?').join(', ')})
                ORDER BY id DESC LIMIT 50`,
              [...lineageIds, ...lineageIds],
            )
          : Promise.resolve([]),
      ]);

      const packageList = packages.map((row) => ({
        id: row.id,
        packageNo: row.package_no,
        modelVersion: row.model_version,
        packageUri: row.package_uri,
        runtimeType: row.runtime_type,
        entrypoint: row.entrypoint,
        requirementsChecksum: row.requirements_checksum,
        verifyStatus: row.verify_status,
        verifyTime: row.verify_time,
        createTime: row.create_time,
        createBy: row.create_by,
      }));

      success(
        res,
        {
          asset: assetMapper(asset),
          features: modelFeatures.map((row) => ({
            code: row.feature_code,
            name: row.feature_name,
            version: Number(row.version),
            status: Number(row.status),
            sceneCode: row.scene_code,
            featureType: row.feature_type,
          })),
          dataset: datasetRows[0]
            ? {
                id: datasetRows[0].id,
                datasetCode: datasetRows[0].dataset_code,
                datasetName: datasetRows[0].dataset_name,
                version: Number(datasetRows[0].version),
                status: datasetRows[0].status,
                checksum: datasetRows[0].checksum,
                sampleCount: Number(datasetRows[0].sample_count),
                positiveCount: Number(datasetRows[0].positive_count),
                negativeCount: Number(datasetRows[0].negative_count),
              }
            : null,
          packages: packageList,
          gateRuns: gateRuns.map((row) => ({
            id: row.id,
            gateRunNo: row.gate_run_no,
            modelVersion: row.model_version,
            result: row.result,
            blockedReasons: row.blocked_reasons,
            executedBy: row.executed_by,
            executedAt: row.executed_at,
          })),
          approvals: approvals.map((row) => ({
            id: row.id,
            approvalNo: row.approval_no,
            conclusion: row.conclusion,
            riskLevel: Number(row.risk_level),
            itopChangeId: row.itop_change_id,
            expireAt: row.expire_at,
            createTime: row.create_time,
            createBy: row.create_by,
          })),
          releases: releases.map((row) => ({
            id: row.id,
            releaseNo: row.release_no,
            channel: row.channel,
            modelVersion: row.model_version,
            packageNo: row.package_no,
            startedAt: row.started_at,
            endedAt: row.ended_at,
            operatorName: row.operator_name,
            reason: row.reason,
          })),
          evaluations: evaluations.map((row) => ({
            id: row.id,
            evalNo: row.eval_no,
            accuracy: row.accuracy === null ? null : Number(row.accuracy),
            recall: row.recall === null ? null : Number(row.recall),
            falsePositiveRate:
              row.false_positive_rate === null ? null : Number(row.false_positive_rate),
            latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
            sampleCount: Number(row.sample_count),
            evaluatedBy: row.evaluated_by,
            createTime: row.create_time,
          })),
          drift: driftRows.map((row) => ({
            driftNo: row.drift_no,
            status: row.status,
            driftScore: row.drift_score === null ? null : Number(row.drift_score),
            sampleCount: Number(row.sample_count),
            windowStart: row.window_start,
            windowEnd: row.window_end,
            computedAt: row.computed_at,
          })),
          lineage: lineageRows.map((row) => ({
            batchId: row.batch_id,
            jobType: row.job_type,
            upstreamType: row.upstream_type,
            upstreamId: row.upstream_id,
            downstreamType: row.downstream_type,
            downstreamId: row.downstream_id,
            createTime: row.create_time,
          })),
          lifecycle: buildLifecycleEvents(asset, {
            packages,
            gateRuns,
            approvals,
            releases,
          }),
          lifecycleNext: nextStatuses(asset.lifecycle_status),
        },
        req,
      );
    }),
  );

  router.put(
    '/assets/:algoCode',
    requireOpsPerm('algo:write'),
    asyncHandler(async (req, res) => {
      const asset = await loadAssetRow(req.params.algoCode);
      const body = req.body || {};
      const fields = [];
      const params = [];
      const setField = (column, value) => {
        fields.push(`${column} = ?`);
        params.push(value);
      };

      if (body.bizScene !== undefined) {
        ensure(
          body.bizScene === null || String(body.bizScene).length <= 64,
          'bizScene 不超过 64 字符',
        );
        setField('biz_scene', body.bizScene || null);
      }
      if (body.assetScope !== undefined) {
        ensure(
          body.assetScope === null
            || Array.isArray(body.assetScope)
            || typeof body.assetScope === 'object',
          'assetScope 必须为数组或对象',
        );
        setField('asset_scope', toJsonOrNull(body.assetScope));
      }
      if (body.ownerName !== undefined) {
        ensure(
          String(body.ownerName || '').trim().length > 0
            && String(body.ownerName).length <= 64,
          'ownerName 必填且不超过 64 字符',
        );
        setField('owner_name', String(body.ownerName).trim());
      }
      if (body.ownerDept !== undefined) {
        ensure(
          body.ownerDept === null || String(body.ownerDept).length <= 64,
          'ownerDept 不超过 64 字符',
        );
        setField('owner_dept', body.ownerDept || null);
      }
      if (body.repoUrl !== undefined) {
        ensure(
          body.repoUrl === null
            || body.repoUrl === ''
            || (/^https?:\/\/\S+$/.test(String(body.repoUrl))
              || /^git@\S+$/.test(String(body.repoUrl)))
            && String(body.repoUrl).length <= 512,
          'repoUrl 必须为 http(s) 或 git@ 地址且不超过 512 字符',
        );
        setField('repo_url', body.repoUrl || null);
      }
      if (body.commitSha !== undefined) {
        ensure(
          body.commitSha === null
            || body.commitSha === ''
            || COMMIT_SHA_PATTERN.test(String(body.commitSha)),
          'commitSha 必须为 40 位十六进制提交号',
        );
        setField('commit_sha', body.commitSha ? String(body.commitSha).toLowerCase() : null);
      }
      if (body.envBaseline !== undefined) {
        ensure(
          body.envBaseline === null || String(body.envBaseline).length <= 128,
          'envBaseline 不超过 128 字符',
        );
        setField('env_baseline', body.envBaseline || null);
      }
      if (body.tags !== undefined) {
        ensure(
          body.tags === null || Array.isArray(body.tags) || typeof body.tags === 'object',
          'tags 必须为数组或对象',
        );
        setField('tags', toJsonOrNull(body.tags));
      }
      if (body.execMode !== undefined) {
        ensure(EXEC_MODES.includes(body.execMode), `execMode 必须为 ${EXEC_MODES.join('/')}`);
        ensureExecModeAllowed(Number(asset.risk_level), body.execMode);
        setField('exec_mode', body.execMode);
      }
      if (body.lifecycleStatus !== undefined) {
        ensure(
          LIFECYCLE_STATUS.includes(body.lifecycleStatus),
          'lifecycleStatus 非法',
        );
        if (body.lifecycleStatus !== asset.lifecycle_status) {
          assertTransition(asset.lifecycle_status, body.lifecycleStatus);
          setField('lifecycle_status', body.lifecycleStatus);
        }
      }

      ensure(fields.length > 0, '没有可更新的字段');
      setField('update_time', formatNow());
      setField('update_by', req.ctx.operator);
      await query(
        `UPDATE algo_asset SET ${fields.join(', ')} WHERE id = ? AND deleted = 0`,
        [...params, asset.id],
      );

      const updated = await loadAssetRow(asset.algo_code);
      success(res, { asset: assetMapper(updated) }, req);
    }),
  );

  router.post(
    '/assets/:algoCode/risk',
    requireOpsPerm('algo:execute'),
    asyncHandler(async (req, res) => {
      const asset = await loadAssetRow(req.params.algoCode);
      const body = req.body || {};
      const riskLevel = validateRiskLevel(body.riskLevel);
      const reason = String(body.reason || '').trim();
      ensure(reason.length > 0, '风险变更理由必填');
      ensure(reason.length <= RISK_REASON_MAX, `风险变更理由不超过 ${RISK_REASON_MAX} 字符`);
      ensure(
        riskLevel !== Number(asset.risk_level),
        '风险等级未发生变化，无需调整',
      );

      const ceiling = EXEC_MODE_CEILING[riskLevel];
      const currentRank = EXEC_MODE_RANK[asset.exec_mode];
      let execMode = asset.exec_mode;
      let downgraded = false;
      if (currentRank > EXEC_MODE_RANK[ceiling]) {
        execMode = ceiling;
        downgraded = true;
      }

      const now = formatNow();
      await query(
        `UPDATE algo_asset
            SET risk_level = ?, exec_mode = ?, update_time = ?, update_by = ?
          WHERE id = ? AND deleted = 0`,
        [riskLevel, execMode, now, req.ctx.operator, asset.id],
      );

      success(
        res,
        {
          algoCode: asset.algo_code,
          riskLevel,
          execMode,
          downgraded,
          reason,
        },
        req,
      );
    }),
  );

  router.get(
    '/assets/:algoCode/lifecycle',
    requireOpsPerm('algo:read'),
    asyncHandler(async (req, res) => {
      const asset = await loadAssetRow(req.params.algoCode);
      const [packages, gateRuns, approvals, releases] = await Promise.all([
        query(
          `SELECT package_no, runtime_type, verify_status, verify_time, create_time, create_by, update_by
             FROM algo_package WHERE model_id = ? AND deleted = 0 ORDER BY id DESC`,
          [asset.model_id],
        ),
        query(
          `SELECT gate_run_no, result, blocked_reasons, executed_by, executed_at
             FROM algo_gate_run WHERE model_id = ? AND deleted = 0 ORDER BY executed_at DESC, id DESC LIMIT 20`,
          [asset.model_id],
        ),
        query(
          `SELECT approval_no, conclusion, create_time, create_by
             FROM algo_approval WHERE model_id = ? AND deleted = 0 ORDER BY id DESC LIMIT 20`,
          [asset.model_id],
        ),
        query(
          `SELECT release_no, channel, reason, started_at, operator_name
             FROM algo_release WHERE model_id = ? AND deleted = 0 ORDER BY id DESC LIMIT 20`,
          [asset.model_id],
        ),
      ]);
      success(
        res,
        {
          algoCode: asset.algo_code,
          lifecycleStatus: asset.lifecycle_status,
          nextStatuses: nextStatuses(asset.lifecycle_status),
          events: buildLifecycleEvents(asset, { packages, gateRuns, approvals, releases }),
        },
        req,
      );
    }),
  );

  return router;
}

module.exports = {
  createAssetsRouter,
  assetMapper,
  ASSET_SELECT,
  loadAssetRow,
  demoClause,
  parseJson,
};
