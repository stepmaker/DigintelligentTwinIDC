/**
 * A3 发布 / 影子 / 目录造数与验收（简化版，复用 A2 已有的 pass 门禁 + approved 审批）
 *
 * 直接复用既有审批 approvalId=1（MODEL-S-05, expired=false），跳过重新造门禁/审批。
 */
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

const BASE = args.base || 'http://127.0.0.1:8000';
const ALGO_CODE = args.algo || 'MODEL-S-05';
const ADMIN = { user: args.user || 'admin', role: args.role || 'admin' };
const APPROVAL_ID = Number(args.approval || 1); // 复用 A2 已造好的 approved 审批

const WITH_DRIFT = Boolean(args['with-drift']);
const WITH_ROLLBACK = Boolean(args['with-rollback']);

function formatDateTime(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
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
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const code = typeof data === 'object' ? data?.success : undefined;
  const ok = response.ok && code !== false;
  if (!ok) {
    const errMsg = typeof data === 'object'
      ? `${data?.errorCode || ''} ${data?.errorMessage || data?.message || text}`
      : text;
    console.error(`  ✗ ${method} ${path} → ${response.status}: ${errMsg}`);
    throw new Error(errMsg);
  }
  return data;
}

async function run() {
  console.log(`\n=== A3 造数与验收：algo=${ALGO_CODE} approval=${APPROVAL_ID} ===\n`);

  // —— Step 1：发起影子发布
  console.log('[1/6] 发起影子发布…');
  const release = await api('POST', '/api/algo/v1/releases', { algoCode: ALGO_CODE });
  console.log(`  ✓ 影子发布 ${release.data.releaseNo}（id=${release.data.id} channel=${release.data.channel}）`);

  // —— Step 2：影子对比上报（无 drift）
  console.log('\n[2/6] 影子对比上报…');
  const now = new Date();
  const start = new Date(now.getTime() - 3600 * 1000);
  const compare = await api('POST', '/api/algo/v1/shadow/compare', {
    releaseId: release.data.id,
    windowStart: formatDateTime(start),
    windowEnd: formatDateTime(now),
    prodCount: 200,
    shadowCount: 200,
    diffCount: WITH_DRIFT ? 40 : 2,
    decisionImpact: WITH_DRIFT,
  });
  console.log(`  ✓ status=${compare.data.status} diffRate=${compare.data.diffRate}${WITH_DRIFT ? ' decision_impact=true' : ''}`);

  // —— Step 3：提交归因（R2 不需要但可验证 R1 场景）
  console.log('\n[3/6] 提交归因留存…');
  const explain = await api('POST', '/api/algo/v1/explain', {
    algoCode: ALGO_CODE,
    method: 'feature_importance',
    topk: [
      { feature: 'cpu_usage', contribution: 0.42, direction: 'up' },
      { feature: 'mem_usage', contribution: 0.28, direction: 'up' },
      { feature: 'network_latency', contribution: -0.16, direction: 'down' },
      { feature: 'queue_depth', contribution: 0.12, direction: 'up' },
    ],
    sampleRef: 'a3-demo-batch',
  });
  console.log(`  ✓ checksum=${explain.data.checksum.slice(0, 16)}… TopK=${explain.data.topk.length}`);

  // —— Step 4：通道提升
  console.log('\n[4/6] 通道提升…');
  let activeReleaseId = release.data.id;
  if (WITH_DRIFT) {
    try {
      // drift 时直接 shadow → active 应被拦截
      await api('POST', `/api/algo/v1/releases/${release.data.id}/promote`, {
        channel: 'active',
        approvalId: APPROVAL_ID,
      });
      console.log('  ✗ drift 时提升 active 应失败，但成功了！');
    } catch (err) {
      console.log(`  ✓ drift 时提升 active 被拦截: ${err.message}`);
      return;
    }
  } else {
    const promoted = await api('POST', `/api/algo/v1/releases/${release.data.id}/promote`, {
      channel: 'canary',
      approvalId: APPROVAL_ID,
    });
    console.log(`  ✓ shadow → canary（releaseId=${promoted.data.id} channel=${promoted.data.channel}）`);

    const active = await api('POST', `/api/algo/v1/releases/${promoted.data.id}/promote`, {
      channel: 'active',
      approvalId: APPROVAL_ID,
    });
    activeReleaseId = active.data.id;
    console.log(`  ✓ canary → active（algo=${active.data.algoCode} channel=${active.data.channel}）`);

    // active 唯一约束：再试一次 promote active → active 应该不行
    try {
      await api('POST', `/api/algo/v1/releases/${active.data.id}/promote`, {
        channel: 'active',
        approvalId: APPROVAL_ID,
      });
      console.log('  ⚠ 同通道 promote 应被拒绝');
    } catch {
      console.log('  ✓ 同通道 promote 被拒绝');
    }
  }

  // —— Step 5：目录预览（rollback 前执行，active 时才 published）
  console.log('\n[5/7] 能力目录预览…');
  const catalog = await api('GET', '/api/algo/v1/catalog');
  const hit = catalog.data.list.filter((row) => row.algoCode === ALGO_CODE);
  console.log(`  · 目录命中 ${hit.length} / 总 ${catalog.data.total} 条，cached=${catalog.data.cached}`);
  if (hit.length > 0) {
    console.log(`  ✓ ${ALGO_CODE} callUrl=${hit[0].callUrl}`);
  }

  // —— Step 6：回滚
  if (WITH_ROLLBACK) {
    console.log('\n[6/7] active → rolled_back…');
    const rollback = await api('POST', `/api/algo/v1/releases/${activeReleaseId}/rollback`, {
      reason: 'A3 验收：应急回滚，影子对比 watch 需要人工介入',
    });
    console.log(`  ✓ previousChannel=${rollback.data.previousChannel}`);
  }

  // —— Step 7：一致性 C4/C6/C7/C8/C10 自检
  console.log('\n[7/7] 一致性自检…');
  const c = await api('GET', '/api/algo/v1/consistency/check');
  const phases = { A3: ['C4', 'C6', 'C7', 'C8', 'C10'], A2: ['C3', 'C5'], A0: ['C1', 'C2'] };
  for (const item of c.data.items) {
    const mark = item.status === 'pass' ? '✓' : item.status === 'fail' ? '✗' : '—';
    const relevant = phases.A3.includes(item.code) ? 'A3●' : phases.A2.includes(item.code) ? 'A2' : phases.A0.includes(item.code) ? 'A0' : 'A5';
    console.log(`  ${mark} ${item.code} ${item.status.padEnd(10)} ${relevant.padEnd(4)} ${item.failureCount || 0}${item.detail ? ` · ${item.detail}` : ''}`);
  }

  console.log('\n=== A3 验收完成 ===\n');
}

run().catch((err) => {
  console.error(`\nA3 验收失败: ${err.message}\n`);
  process.exit(1);
});
