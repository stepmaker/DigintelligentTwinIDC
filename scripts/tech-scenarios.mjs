/**
 * T1/T4 技术治理场景脚本
 *   T1：登记 5 类资产 → 版本 → 制品 → 依赖 → 查询
 *   T4：变更单创建 → 审批 → 执行 → 基线矩阵 → 看板聚合 → CSV 导出（含 DEMO-TECH-CHG-001）
 *
 * 用法：
 *   node scripts/tech-scenarios.mjs                  # 默认跑 T1 造数并自检（base=http://127.0.0.1:8000）
 *   node scripts/tech-scenarios.mjs T4               # 跑 T4 变更闭环场景（含变更单 DEMO-TECH-CHG-001）
 *   node scripts/tech-scenarios.mjs ALL              # 依次跑 T1 + T4
 *   node scripts/tech-scenarios.mjs --clean          # 清理 DEMO-TECH- 演示数据（子表优先）
 *   node scripts/tech-scenarios.mjs --clean --all    # 清空技术治理业务表（保留规则/策略表）
 *
 * 说明：
 *   - 造数全部走 HTTP 接口，与页面同一鉴权与审计口径；
 *   - 清理直连数据库，按 例外→漏洞→扫描→变更→基线→准入→信创→债务→制品→版本→资产
 *     顺序删除，并清理 job_type='tech-dependency' 的 dg_lineage 边；
 *   - 依赖边只通过接口写入，脚本不直接 INSERT dg_lineage。
 */
import { createHash } from 'node:crypto';
import process from 'node:process';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((item) => item.startsWith('--'))
    .map((item) => {
      const [key, value] = item.replace(/^--/, '').split('=');
      return [key, value === undefined ? '1' : value];
    }),
);

const POSITIONAL = process.argv.slice(2).filter((item) => !item.startsWith('--'));
const MODE = (POSITIONAL[0] || 'T1').toUpperCase();
const BASE = args.base || process.env.TECH_BASE_URL || 'http://127.0.0.1:8000';
const ADMIN = { user: args.user || 'engineer', role: args.role || 'engineer' };
const CLEAN = Boolean(args.clean);
const CLEAN_ALL = Boolean(args.all);
const PREFIX = 'DEMO-TECH-';

const SCENARIO_ASSETS = [
  { code: 'DEMO-TECH-SCN-01', name: '场景-计算节点驱动', category: 'infra', subType: 'driver', providerType: 'open_source', criticality: 2, owner: 'engineer' },
  { code: 'DEMO-TECH-SCN-02', name: '场景-基础软件运行时', category: 'software', subType: 'runtime', providerType: 'open_source', criticality: 3, owner: 'engineer' },
  { code: 'DEMO-TECH-SCN-03', name: '场景-消息中间件', category: 'platform', subType: 'mq', providerType: 'commercial', criticality: 1, owner: 'engineer' },
  { code: 'DEMO-TECH-SCN-04', name: '场景-自研巡检服务', category: 'self_dev', subType: 'service', providerType: 'self_dev', criticality: 2, owner: 'engineer' },
  { code: 'DEMO-TECH-SCN-05', name: '场景-运维平台交付包', category: 'delivery', subType: 'web', providerType: 'self_dev', criticality: 2, owner: 'engineer' },
];

function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex');
}

async function api(method, path, body, identity = ADMIN) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-DG-User': identity.user,
      'X-DG-Role': identity.role,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  const ok = response.ok && (typeof data !== 'object' || data?.success !== false);
  if (!ok) {
    const message = typeof data === 'object'
      ? `${data?.errorCode || ''} ${data?.errorMessage || ''}`.trim()
      : String(text);
    const error = new Error(`${method} ${path} → ${response.status} ${message}`);
    error.status = response.status;
    error.payload = data;
    throw error;
  }
  return data;
}

async function ensureAsset(item) {
  try {
    const created = await api('POST', '/api/tech/v1/assets', {
      assetCode: item.code,
      assetName: item.name,
      category: item.category,
      subType: item.subType,
      providerType: item.providerType,
      criticality: item.criticality,
      owner: item.owner,
      department: '运维研发部',
      description: 'T1 场景脚本演示资产',
    });
    console.log(`  ✓ 登记 ${item.code}（${item.category}）`);
    return { asset: created.data.asset, created: true };
  } catch (error) {
    if (error.status !== 409) throw error;
    const found = await api('GET', `/api/tech/v1/assets/${item.code}`);
    console.log(`  · ${item.code} 已存在，复用 id=${found.data.asset.id}`);
    return { asset: found.data.asset, created: false };
  }
}

async function ensureVersion(asset) {
  const version = '1.0.0';
  const digest = `sha256:${sha256(`${asset.assetCode}:image`)}`;
  try {
    const created = await api('POST', `/api/tech/v1/assets/${asset.assetCode}/versions`, {
      version,
      releaseDate: '2026-12-01',
      imageDigest: digest,
      artifactChecksum: sha256(`${asset.assetCode}:package`),
      notes: 'T1 场景脚本演示版本',
      artifacts: [
        {
          artifactType: 'image',
          uri: `registry.local:5000/demo/${asset.assetCode.toLowerCase()}:${version}`,
          sha256: sha256(`${asset.assetCode}:image-artifact`),
          signatureStatus: 'signed',
        },
      ],
    });
    console.log(`  ✓ ${asset.assetCode} 版本 ${version}（id=${created.data.version.id}，含 1 个制品）`);
    return created.data.version;
  } catch (error) {
    if (error.status !== 409) throw error;
    const list = await api('GET', `/api/tech/v1/assets/${asset.assetCode}/versions`);
    const existing = list.data.list.find((item) => item.version === version);
    if (!existing) throw error;
    console.log(`  · ${asset.assetCode} 版本 ${version} 已存在，复用 id=${existing.id}`);
    return existing;
  }
}

async function verifyVersion(version) {
  try {
    await api('POST', `/api/tech/v1/versions/${version.id}/verify`, { notes: 'T1 场景脚本校验通过' });
    console.log(`  ✓ 版本 ${version.id} 校验留痕（verified）`);
  } catch (error) {
    if (error.status !== 409) throw error;
    console.log(`  · 版本 ${version.id} 已校验，跳过`);
  }
}

async function reportDependencies(asset, upstream, downstream) {
  const payload = {
    upstreamVersionId: upstream.id,
    downstreamVersionIds: downstream.map((item) => item.id),
  };
  const result = await api(
    'POST',
    `/api/tech/v1/assets/${asset.assetCode}/dependencies/report`,
    payload,
  );
  console.log(
    `  ✓ ${asset.assetCode} 依赖上报：边 ${result.data.edgeCount}，新增 ${result.data.written}，幂等跳过 ${result.data.skipped}`,
  );
  return result.data;
}

async function runScenario() {
  console.log(`\n=== T1 技术台账场景造数：base=${BASE} user=${ADMIN.user} ===\n`);

  const created = [];
  for (const item of SCENARIO_ASSETS) {
    const { asset } = await ensureAsset(item);
    created.push(asset);
  }

  console.log('\n[2/4] 登记版本与制品…');
  const versions = [];
  for (let index = 0; index < created.length; index += 1) {
    versions.push(await ensureVersion(created[index]));
  }

  console.log('\n[3/4] 版本校验留痕…');
  await verifyVersion(versions[0]);

  console.log('\n[4/4] 上报依赖并回查拓扑…');
  const report = await reportDependencies(created[0], versions[0], versions.slice(1));
  const topology = await api(
    'GET',
    `/api/tech/v1/assets/${created[0].assetCode}/dependencies?direction=both&depth=3`,
  );
  const summary = topology.data.summary || {};
  console.log(
    `  ✓ 拓扑：节点 ${topology.data.nodes.length}，边 ${topology.data.edges.length}，上游 ${summary.upstreamCount || 0} / 下游 ${summary.downstreamCount || 0}`,
  );

  console.log('\n=== 汇总 ===');
  console.log(`  资产 ${created.length} 个，版本 ${versions.length} 个，依赖边写入 ${report.written} 条`);
  console.log(`  列表回查：GET /api/tech/v1/assets?keyword=${PREFIX}`);
  console.log('  清理：node scripts/tech-scenarios.mjs --clean\n');
}

/** 登记指定版本（幂等，重复 409 时复用） */
async function ensureVersionNamed(asset, version, notes) {
  const digest = `sha256:${sha256(`${asset.assetCode}:image:${version}`)}`;
  try {
    const created = await api('POST', `/api/tech/v1/assets/${asset.assetCode}/versions`, {
      version,
      releaseDate: '2026-12-05',
      imageDigest: digest,
      artifactChecksum: sha256(`${asset.assetCode}:package:${version}`),
      notes,
      artifacts: [
        {
          artifactType: 'image',
          uri: `registry.local:5000/demo/${asset.assetCode.toLowerCase()}:${version}`,
          sha256: sha256(`${asset.assetCode}:image-artifact:${version}`),
          signatureStatus: 'signed',
        },
      ],
    });
    console.log(`  ✓ ${asset.assetCode} 版本 ${version}（id=${created.data.version.id}）`);
    return created.data.version;
  } catch (error) {
    if (error.status !== 409) throw error;
    const list = await api('GET', `/api/tech/v1/assets/${asset.assetCode}/versions`);
    const existing = list.data.list.find((item) => item.version === version);
    if (!existing) throw error;
    console.log(`  · ${asset.assetCode} 版本 ${version} 已存在，复用 id=${existing.id}`);
    return existing;
  }
}

/** 清理指定资产的历史变更/基线，保证 T4 场景重复运行不堆积 */
async function resetT4Asset(conn, assetCode) {
  const [rows] = await conn.query('SELECT id FROM tech_asset WHERE asset_code = ?', [assetCode]);
  const ids = rows.map((row) => Number(row.id));
  if (ids.length === 0) return 0;
  const marks = ids.map(() => '?').join(', ');
  await conn.query(`DELETE FROM tech_change WHERE asset_id IN (${marks})`, ids);
  await conn.query(`DELETE FROM tech_baseline WHERE asset_id IN (${marks})`, ids);
  return ids.length;
}

async function runT4Scenario() {
  console.log(`\n=== T4 技术变更场景造数：base=${BASE} user=${ADMIN.user} ===\n`);
  const code = 'DEMO-TECH-CHG-001';

  // 先清理该资产的历史变更/基线（直连 DB，幂等），再走 HTTP 造数
  const conn = await connectDb();
  try {
    const reset = await resetT4Asset(conn, code);
    if (reset) console.log(`  · 清理 ${code} 历史变更/基线（资产 ${reset} 个），保证幂等`);
  } finally {
    await conn.end();
  }

  console.log('\n[1/5] 登记变更演示资产与两个版本…');
  const { asset } = await ensureAsset({
    code,
    name: '场景-变更演示服务',
    category: 'software',
    subType: 'service',
    providerType: 'self_dev',
    criticality: 2,
    owner: 'engineer',
  });
  await ensureVersionNamed(asset, '1.0.0', 'T4 变更演示基线版本');
  await ensureVersionNamed(asset, '2.0.0', 'T4 变更演示目标版本');

  console.log('\n[2/5] 创建变更单（生产环境·升级·含回滚预案）…');
  const created = await api('POST', '/api/tech/v1/changes', {
    assetId: asset.id,
    environment: 'prod',
    changeType: 'upgrade',
    fromVersion: '1.0.0',
    toVersion: '2.0.0',
    riskLevel: 2,
    rollbackPlan:
      '回滚至镜像 registry.local:5000/demo/demo-tech-chg-001:1.0.0；恢复配置快照；验证健康检查通过后对外恢复流量。',
    reason: 'T4 场景：演示完整变更单 创建→审批→执行→基线同步 闭环（DEMO-TECH-CHG-001）',
  });
  const change = created.data.change;
  console.log(`  ✓ 变更已创建：${change.changeNo}（审批=${change.approvalStatus}，执行=${change.executeStatus}）`);

  console.log('\n[3/5] 审批变更（iTop 未配置时降级标记）…');
  const approved = await api('POST', `/api/tech/v1/changes/${change.changeNo}/approve`);
  const itop = approved.data.itop || {};
  console.log(
    `  ✓ 审批通过：状态=${approved.data.change.approvalStatus}，iTop=${itop.success ? `已建单 ${itop.ticketId || ''}` : (itop.reason === 'not_configured' ? '未配置，工单降级' : `建单失败:${itop.reason || ''}`)}`,
  );

  console.log('\n[4/5] 执行变更（事务内更新资产版本与基线）…');
  const executed = await api('POST', `/api/tech/v1/changes/${change.changeNo}/execute`);
  console.log(
    `  ✓ 执行成功：执行=${executed.data.change.executeStatus}，基线已同步至 ${executed.data.change.toVersion}`,
  );

  console.log('\n[5/5] 回查基线矩阵 / 看板聚合 / CSV 导出…');
  const matrix = await api('GET', '/api/tech/v1/baselines/matrix');
  const matrixList = Array.isArray(matrix.data?.list) ? matrix.data.list : [];
  console.log(`  ✓ 基线矩阵：total=${matrix.data?.total ?? 'n/a'}，rows=${matrixList.length}`);
  const overview = await api('GET', '/api/tech/v1/overview');
  console.log(`  ✓ 看板聚合：keys=${Object.keys(overview.data || {}).join(',') || '(empty)'}`);
  // 导出仅 admin 有 tech:export，用 admin 身份调用以验证权限边界与导出链路
  const ADMIN_EXPORT = { user: 'admin', role: 'admin' };
  const exported = await api('GET', '/api/tech/v1/export?type=changes&pageSize=50', undefined, ADMIN_EXPORT);
  const csvText = typeof exported === 'string' ? exported : (exported.data ?? '');
  const rowCount = String(csvText).split('\n').filter((line) => line.trim()).length - 1;
  console.log(`  ✓ 变更导出：CSV 行数≈${Math.max(rowCount, 0)}（含表头）`);

  console.log('\n=== 汇总 ===');
  console.log(
    `  变更单 ${change.changeNo}：创建→审批(${approved.data.change.approvalStatus})→执行(${executed.data.change.executeStatus}) 闭环完成`,
  );
  console.log('  清理：node scripts/tech-scenarios.mjs --clean\n');
}

async function connectDb() {
  let mysql;
  try {
    mysql = await import('mysql2/promise');
  } catch {
    throw new Error('mysql2 未安装，请先在项目根目录执行 npm install');
  }
  return mysql.default.createConnection({
    host: process.env.OPS_DB_HOST || process.env.DG_DB_HOST || '127.0.0.1',
    port: Number(process.env.OPS_DB_PORT || process.env.DG_DB_PORT || 3306),
    user: process.env.OPS_DB_USER || process.env.DG_DB_USER || 'itop',
    password: process.env.OPS_DB_PASSWORD || process.env.DG_DB_PASSWORD || 'itop_pass',
    database: process.env.OPS_DB_NAME || 'itop_ops',
    multipleStatements: false,
  });
}

function sanitizeSchema(value) {
  return String(value || 'itop_dg').replace(/[^0-9A-Za-z_]/g, '') || 'itop_dg';
}

async function runClean() {
  const conn = await connectDb();
  const counts = {};
  const prefixSql = CLEAN_ALL ? '' : " AND asset_code LIKE 'DEMO-TECH-%'";
  try {
    const [assetRows] = await conn.query(`SELECT id FROM tech_asset WHERE 1=1${prefixSql}`);
    const assetIds = assetRows.map((row) => Number(row.id));
    const [versionRows] = assetIds.length
      ? await conn.query(
        `SELECT id FROM tech_asset_version WHERE asset_id IN (${assetIds.map(() => '?').join(', ')})`,
        assetIds,
      )
      : [[]];
    const versionIds = versionRows.map((row) => Number(row.id));

    const lineageSchema = sanitizeSchema(process.env.DG_DB_NAME);
    if (CLEAN_ALL) {
      const [result] = await conn.query(
        `DELETE FROM \`${lineageSchema}\`.dg_lineage WHERE job_type = 'tech-dependency'`,
      );
      counts['dg_lineage(tech-dependency)'] = result.affectedRows;
    } else if (versionIds.length > 0) {
      const marks = versionIds.map(() => '?').join(', ');
      const [result] = await conn.query(
        `DELETE FROM \`${lineageSchema}\`.dg_lineage
          WHERE job_type = 'tech-dependency'
            AND (upstream_id IN (${marks}) OR downstream_id IN (${marks}))`,
        [...versionIds.map(String), ...versionIds.map(String)],
      );
      counts['dg_lineage(tech-dependency)'] = result.affectedRows;
    }

    const [exception] = CLEAN_ALL
      ? await conn.query('DELETE FROM tech_exception')
      : await conn.query(
        "DELETE FROM tech_exception WHERE scope_ref LIKE 'DEMO-TECH-%'",
      );
    counts.tech_exception = exception.affectedRows;

    const byAsset = ['tech_admission', 'tech_debt', 'tech_xinchuang'];
    for (const table of byAsset) {
      const [result] = assetIds.length
        ? await conn.query(
          `DELETE FROM ${table} WHERE asset_id IN (${assetIds.map(() => '?').join(', ')})`,
          assetIds,
        )
        : [{ affectedRows: 0 }];
      counts[table] = result.affectedRows;
    }

    const [scanRows] = CLEAN_ALL
      ? await conn.query('SELECT id FROM tech_scan')
      : await conn.query(
        `SELECT id FROM tech_scan
          WHERE scan_no LIKE 'DEMO-TECH-%' OR target_ref LIKE 'demo/%'`,
      );
    const scanIds = scanRows.map((row) => Number(row.id));
    if (scanIds.length > 0) {
      const marks = scanIds.map(() => '?').join(', ');
      const [vuln] = await conn.query(`DELETE FROM tech_vulnerability WHERE scan_id IN (${marks})`, scanIds);
      counts.tech_vulnerability = vuln.affectedRows;
      const [scan] = await conn.query(`DELETE FROM tech_scan WHERE id IN (${marks})`, scanIds);
      counts.tech_scan = scan.affectedRows;
    } else {
      counts.tech_vulnerability = 0;
      counts.tech_scan = 0;
    }

    if (assetIds.length > 0) {
      const marks = assetIds.map(() => '?').join(', ');
      const [change] = await conn.query(`DELETE FROM tech_change WHERE asset_id IN (${marks})`, assetIds);
      counts.tech_change = change.affectedRows;
      const [baseline] = await conn.query(`DELETE FROM tech_baseline WHERE asset_id IN (${marks})`, assetIds);
      counts.tech_baseline = baseline.affectedRows;
    } else {
      counts.tech_change = 0;
      counts.tech_baseline = 0;
    }

    if (versionIds.length > 0) {
      const marks = versionIds.map(() => '?').join(', ');
      const [artifact] = await conn.query(
        `DELETE FROM tech_artifact WHERE asset_version_id IN (${marks})`,
        versionIds,
      );
      counts.tech_artifact = artifact.affectedRows;
      const [version] = await conn.query(`DELETE FROM tech_asset_version WHERE id IN (${marks})`, versionIds);
      counts.tech_asset_version = version.affectedRows;
    } else {
      counts.tech_artifact = 0;
      counts.tech_asset_version = 0;
    }

    const [asset] = assetIds.length
      ? await conn.query(`DELETE FROM tech_asset WHERE id IN (${assetIds.map(() => '?').join(', ')})`, assetIds)
      : [{ affectedRows: 0 }];
    counts.tech_asset = asset.affectedRows;

    console.table(counts);
    const total = Object.values(counts).reduce((sum, value) => sum + Number(value || 0), 0);
    console.log(`\n=== 清理完成：${CLEAN_ALL ? '全部技术治理业务数据' : `${PREFIX}* 演示数据`}，共删除 ${total} 行 ===\n`);
  } finally {
    await conn.end();
  }
}

async function main() {
  if (CLEAN) {
    await runClean();
    return;
  }
  if (MODE === 'T4') {
    await runT4Scenario();
    return;
  }
  if (MODE === 'ALL') {
    await runScenario();
    await runT4Scenario();
    return;
  }
  await runScenario();
}

main().catch((error) => {
  console.error(`\n✗ 执行失败：${error.message}\n`);
  process.exitCode = 1;
});
