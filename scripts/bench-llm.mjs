/**
 * P0-03 Ollama LLM 压测脚本 — TTFT / 吞吐 / 并发
 *
 * 目标：为方案 §7.2 模型选型与档位结论提供数据
 *       CPU 模式 qwen2.5-coder:3b 作为当前基线，判定能否承担 P1/P2 推理负载
 *
 * 用法：
 *   node scripts/bench-llm.mjs
 *   node scripts/bench-llm.mjs --model=qwen2.5-coder:3b --concurrency=4 --requests=20
 *   node scripts/bench-llm.mjs --benchmark=ollama --host=127.0.0.1:11434
 *
 * 压测维度：
 *   1. TTFT（首 token time）：单请求、10 次，取 P50/P95/P99
 *   2. 稳态吞吐：固定并发 × N 请求，测 tokens/s 与 wall time
 *   3. 并发爬坡：1 → 2 → 4 → 8 并发，观察延迟退化拐点
 *
 * 退出判据（§13.2 P0-03）：
 *   - CPU 基线 TTFT P95 ≤ 10s（3B 模型）
 *   - 吞吐 tokens/s ≥ 5 * concurrency（7B 模型 ≥ 2 * concurrency）
 *   - 并发 8 下无失败
 *
 * 产出：testdata/acceptance-10/report/p0-03-llm-<ts>.{json,md}
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// ---- 参数解析 ----
function parseArgs(argv) {
  const result = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const body = item.slice(2);
    const index = body.indexOf('=');
    if (index >= 0) result[body.slice(0, index)] = body.slice(index + 1);
    else result[body] = true;
  }
  return result;
}
const args = parseArgs(process.argv.slice(2));

const MODEL = String(args.model || process.env.OLLAMA_MODEL || 'qwen2.5-coder:3b');
const HOST = String(args.host || process.env.OLLAMA_HOST || '127.0.0.1:11434');
const BASE_URL = `http://${HOST}`;
const TOTAL_REQUESTS = Math.max(5, Number(args.requests) || 20);
const WARMUP_REQUESTS = Math.max(1, Number(args.warmup) || 2);
const CONCURRENCY_LEVELS = [1, 2, 4, 8];
const TIMEOUT_MS = Math.max(30000, Number(args.timeout) || 120000);
const OUTPUT_DIR = path.join(ROOT, 'testdata', 'acceptance-10', 'report');
const TIMESTAMP = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');

const PROMPTS = [
  'Say hello in one word.',
  'What is 2 + 2? Reply with a number.',
  'Name three colors. Reply only with comma-separated.',
  'How many letters in "hello"? Reply with a number.',
  'Convert 15 to binary. Reply with only digits.',
];

// ---- HTTP 客户端 ----
async function postJSON(url, body, timeoutMs = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startNs = process.hrtime.bigint();
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await res.text();
    let data;
    try { data = JSON.parse(raw); } catch { return { ok: false, status: res.status, error: `非 JSON 响应: ${raw.slice(0, 60)}`, elapsedMs: Number(process.hrtime.bigint() - startNs) / 1_000_000 }; }
    return { ok: res.ok, status: res.status, data, elapsedMs: Number(process.hrtime.bigint() - startNs) / 1_000_000 };
  } catch (e) {
    return { ok: false, error: e.message, elapsedMs: Number(process.hrtime.bigint() - startNs) / 1_000_000 };
  } finally {
    clearTimeout(timer);
  }
}
async function getJSON(url, timeoutMs = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startNs = process.hrtime.bigint();
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    const data = await res.json();
    return { ok: res.ok, status: res.status, data, elapsedMs: Number(process.hrtime.bigint() - startNs) / 1_000_000 };
  } catch (e) {
    return { ok: false, error: e.message, elapsedMs: Number(process.hrtime.bigint() - startNs) / 1_000_000 };
  } finally {
    clearTimeout(timer);
  }
}

// ---- 辅助：统计 ----
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.round((sorted.length - 1) * p / 100);
  return sorted[idx];
}
function summarize(values, unit = 'ms') {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return { count: 0 };
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    count: sorted.length,
    min: +sorted[0].toFixed(2),
    max: +sorted[sorted.length - 1].toFixed(2),
    mean: +(sum / sorted.length).toFixed(2),
    p50: +percentile(sorted, 50).toFixed(2),
    p95: +percentile(sorted, 95).toFixed(2),
    p99: +percentile(sorted, 99).toFixed(2),
    unit,
  };
}

// ---- 探测 Ollama ----
async function probe() {
  console.log(`[probe] 连接 ${BASE_URL} ...`);
  const tags = await getJSON(`${BASE_URL}/api/tags`, 10000);
  if (!tags.ok) {
    console.error(`[probe] Ollama 不可达: ${tags.error}`);
    process.exit(2);
  }
  const models = tags.data.models || [];
  const hasModel = models.some((m) => (m.name || '').startsWith(MODEL));
  if (!hasModel) {
    console.error(`[probe] 模型 ${MODEL} 未加载。可用: ${models.map((m) => m.name).join(', ')}`);
    console.error(`[probe] docker exec ollama ollama pull ${MODEL}`);
    process.exit(2);
  }
  const show = await postJSON(`${BASE_URL}/api/show`, { name: MODEL }, 15000);
  const info = show.data || {};
  console.log(`[probe] model=${MODEL} size=${info.size ? (info.size / 1024 ** 3).toFixed(1) + 'GB' : '?'} family=${info.details?.family || '?'}`);
  return { info };
}

// ---- 测试 1：TTFT ----
async function benchTTFT() {
  console.log(`\n[1/3] TTFT 压测（单请求串行 × ${TOTAL_REQUESTS}）`);
  const latenciesMs = [];
  const firstTokenMsList = [];
  const responseTokens = [];
  let errorCount = 0;

  for (let i = 0; i < TOTAL_REQUESTS; i++) {
    const prompt = PROMPTS[i % PROMPTS.length];
    const res = await postJSON(`${BASE_URL}/api/generate`, {
      model: MODEL, prompt, stream: false, options: { temperature: 0 },
    });
    if (!res.ok) {
      errorCount++;
      console.warn(`  [${i + 1}/${TOTAL_REQUESTS}] ERR: ${res.error}`);
      continue;
    }
    const d = res.data;
    const totalMs = d.total_duration ? d.total_duration / 1_000_000 : res.elapsedMs;
    const ttftMs = d.load_duration ? d.load_duration / 1_000_000 : 0;
    latenciesMs.push(totalMs);
    firstTokenMsList.push(ttftMs);
    responseTokens.push(d.eval_count || 0);
    process.stdout.write(`  [${i + 1}/${TOTAL_REQUESTS}] ttft=${ttftMs.toFixed(0)}ms total=${totalMs.toFixed(0)}ms tokens=${d.eval_count || '?'}\r`);
  }
  process.stdout.write('\n');
  const result = {
    ttft: summarize(firstTokenMsList),
    total: summarize(latenciesMs),
    tokensPerSec: {
      mean: +((responseTokens.reduce((a, b) => a + b, 0) / (latenciesMs.reduce((a, b) => a + b, 0) / 1000)) || 0).toFixed(2),
      totalTokens: responseTokens.reduce((a, b) => a + b, 0),
      totalSeconds: +(latenciesMs.reduce((a, b) => a + b, 0) / 1000).toFixed(2),
    },
    errors: errorCount,
  };
  console.log(`  TTFT P50=${result.ttft.p50}ms P95=${result.ttft.p95}ms P99=${result.ttft.p99}ms | errors=${errorCount}`);
  return result;
}

// ---- 测试 2：并发爬坡 ----
async function benchConcurrency() {
  console.log(`\n[2/3] 并发爬坡压测（并发 ${CONCURRENCY_LEVELS.join(' → ')}）`);
  const allResults = {};
  for (const conc of CONCURRENCY_LEVELS) {
    console.log(`  --- concurrency=${conc} ---`);
    const perTask = Math.ceil(TOTAL_REQUESTS / conc);
    const results = [];
    let errors = 0;
    const wallStart = process.hrtime.bigint();

    async function worker(id) {
      for (let i = 0; i < perTask; i++) {
        const prompt = PROMPTS[(id * perTask + i) % PROMPTS.length];
        const res = await postJSON(`${BASE_URL}/api/generate`, {
          model: MODEL, prompt, stream: false, options: { temperature: 0 },
        });
        if (!res.ok) { errors++; continue; }
        const d = res.data;
        const totalMs = d.total_duration ? d.total_duration / 1_000_000 : res.elapsedMs;
        results.push({ totalMs, tokens: d.eval_count || 0 });
      }
    }
    await Promise.all(Array.from({ length: conc }, (_, i) => worker(i)));
    const wallNs = process.hrtime.bigint();
    const wallSeconds = Number(wallNs - wallStart) / 1_000_000_000;
    const totalTokens = results.reduce((a, b) => a + b.tokens, 0);
    const result = {
      concurrency: conc,
      requests: results.length,
      errors,
      wallSeconds: +wallSeconds.toFixed(2),
      tokensPerSec: +(totalTokens / wallSeconds).toFixed(2),
      latency: summarize(results.map((r) => r.totalMs)),
    };
    allResults[conc] = result;
    console.log(`    requests=${result.requests} errors=${errors} wall=${wallSeconds.toFixed(1)}s tok/s=${result.tokensPerSec} latP50=${result.latency.p50}ms P95=${result.latency.p95}ms`);
  }
  return allResults;
}

// ---- 测试 3：Ollama 服务健康 ----
async function benchHealth() {
  console.log(`\n[3/3] 服务健康检查`);
  const res = await getJSON(`${BASE_URL}/api/tags`, 10000);
  const ps = await getJSON(`${BASE_URL}/api/ps`, 10000);
  const loadAvg = ps.data?.processor?.usage ?? ps.data?.gpu?.usage ?? null;
  const memUsed = ps.data?.memory?.used ?? null;
  const memTotal = ps.data?.memory?.total ?? null;
  const info = {
    models: (res.data.models || []).map((m) => ({ name: m.name, sizeGB: +((m.size || 0) / 1024 ** 3).toFixed(2) })),
    running: (ps.data.models || []).map((m) => m.name),
    cpuLoadAvg: loadAvg,
    memory: memTotal ? { used: +((memUsed / 1024 ** 3).toFixed(2)), total: +((memTotal / 1024 ** 3).toFixed(2)) } : null,
  };
  console.log(`  models: ${info.models.map((m) => m.name + ' (' + m.sizeGB + 'GB)').join(', ')}`);
  if (info.memory) console.log(`  memory: ${info.memory.used}/${info.memory.total} GB`);
  return info;
}

// ---- 退出判据评估 ----
function evaluateCriteria(ttft, concurrency) {
  const modelTag = MODEL.includes(':') ? MODEL.split(':')[0] : MODEL;
  const modelSizeTag = MODEL.includes(':3b') ? '3b' : MODEL.includes(':7b') ? '7b' : 'other';
  const p95Threshold = modelSizeTag === '3b' ? 10000 : modelSizeTag === '7b' ? 30000 : 60000;
  const conc8 = concurrency[8];
  const crit = {
    ttft_p95_le_10s: { pass: ttft.ttft.p95 <= p95Threshold, value: ttft.ttft.p95, threshold: p95Threshold, label: `TTFT P95 ≤ ${p95Threshold / 1000}s` },
    no_errors_at_conc8: { pass: conc8 ? conc8.errors === 0 : true, value: conc8?.errors ?? 0, label: '并发 8 无失败' },
    conc8_tokens_per_sec: { pass: conc8 ? conc8.tokensPerSec >= 5 * 8 : true, value: conc8?.tokensPerSec ?? 0, threshold: 40, label: '并发 8 吞吐 ≥ 40 tok/s' },
  };
  return { modelTag, modelSizeTag, criteria: crit };
}

// ---- 报告生成 ----
function writeReport(result) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const jsonPath = path.join(OUTPUT_DIR, `p0-03-llm-${TIMESTAMP}.json`);
  const mdPath = path.join(OUTPUT_DIR, `p0-03-llm-${TIMESTAMP}.md`);
  fs.writeFileSync(jsonPath, JSON.stringify(result, null, 2));
  const c = result.evaluation.criteria;
  const allPass = Object.values(c).every((x) => x.pass);
  let md = `# P0-03 Ollama LLM 压测报告\n\n`;
  md += `**时间：** ${new Date().toISOString()}\n`;
  md += `**模型：** ${result.model.name} (${result.model.sizeGB}GB)\n`;
  md += `**主机：** ${result.model.host}\n\n`;
  md += `## 1. TTFT（首 token 延迟）\n\n`;
  md += `| 指标 | 值 (ms) |\n|---|---|\n`;
  for (const [k, v] of Object.entries(result.ttft.ttft)) md += `| TTFT ${k} | ${v} |\n`;
  md += `| **端到端总耗时** | |\n`;
  for (const [k, v] of Object.entries(result.ttft.total)) md += `| Total ${k} | ${v} |\n`;
  md += `\n| tokens/s | total_tokens | wall_s |\n|---|---|---|\n`;
  md += `| ${result.ttft.tokensPerSec.mean} | ${result.ttft.tokensPerSec.totalTokens} | ${result.ttft.tokensPerSec.totalSeconds} |\n`;
  md += `\n## 2. 并发爬坡\n\n| conc | requests | errors | wall_s | tok/s | latP50 | latP95 |\n|---|---|---|---|---|---|---|\n`;
  for (const [k, v] of Object.entries(result.concurrency)) {
    md += `| ${k} | ${v.requests} | ${v.errors} | ${v.wallSeconds} | ${v.tokensPerSec} | ${v.latency.p50} | ${v.latency.p95} |\n`;
  }
  md += `\n## 3. 退出判据（§13.2 P0-03）\n\n| 判据 | pass | 实测 | 阈值 |\n|---|---|---|---|\n`;
  for (const [key, val] of Object.entries(c)) md += `| ${val.label} | ${val.pass ? '✅' : '❌'} | ${val.value}${val.unit ? ' ' + val.unit : ''} | ${val.threshold ?? '-'}${val.unit ? ' ' + val.unit : ''} |\n`;
  md += `\n**结论：** ${allPass ? '✅ 全部达标，可作为 P1/P2 推理基线' : '⚠️ 部分未达标，需评估 CPU 模式是否足够'}\n`;
  fs.writeFileSync(mdPath, md);
  console.log(`\n📄 报告：${mdPath}`);
  console.log(`📄 JSON：${jsonPath}`);
  console.log(`\n**退出判据：** ${allPass ? '✅ 全部通过' : '⚠️ 有未通过项，详见报告'}`);
}

// ---- MAIN ----
(async () => {
  const { info } = await probe();
  const ttft = await benchTTFT();
  const concurrency = await benchConcurrency();
  const health = await benchHealth();
  const evaluation = evaluateCriteria(ttft, concurrency);
  writeReport({
    model: { name: MODEL, host: BASE_URL, sizeGB: +((info.size || 0) / 1024 ** 3).toFixed(2), details: info.details },
    ttft,
    concurrency,
    health,
    evaluation,
    timestamp: new Date().toISOString(),
  });
})().catch((e) => { console.error('FATAL:', e); process.exit(1); });
