/**
 * §10.6 运营指标基线对照：按真实表取数，分别计算基线期与观察期。
 *
 * 输出 M-01～M-12（value/target/pass/sample/note）与两期 L-01～L-07；
 * 样本不足或缺少基线时 value/pass 保持 null，不伪造达标。
 */
const { query } = require('../db');
const { formatNow } = require('../common/utils');
const { computeEffectMetric } = require('./i0');
const { collectEffectInput, evaluateTarget } = require('./effect-inputs');
const { computeOperationsMetrics } = require('./operations-metrics');

const DAY_MS = 24 * 60 * 60 * 1000;
const BASELINE_DEPENDENT = new Set(['M-02', 'M-04', 'M-07']);
const SNAPSHOT_ONLY = new Set(['M-07']);

function normalizeBoundary(value, fallback) {
  if (!value) return fallback;
  const text = /^\d{4}-\d{2}-\d{2}$/.test(String(value))
    ? `${value} 00:00:00`
    : String(value).replace('T', ' ');
  const date = new Date(text.replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? fallback : formatNow(date);
}

async function loadMetricDefinitions() {
  const rows = await query(
    `SELECT metric_code, metric_name, calc_code, target_text, version
       FROM ops_effect_metric
      WHERE deleted = 0
      ORDER BY metric_code, version DESC`,
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.metric_code)) map.set(row.metric_code, row);
  }
  return [...map.values()].sort((a, b) => a.metric_code.localeCompare(b.metric_code));
}

async function computeValue(calcCode, ctx) {
  const collected = await collectEffectInput(calcCode, ctx);
  if (!collected.input) {
    return { value: null, detail: {}, sampleCount: 0, note: collected.note };
  }
  try {
    const computed = computeEffectMetric(calcCode, collected.input);
    return {
      value: computed.value,
      detail: computed.detail,
      sampleCount: computed.sampleCount,
      note: collected.note || '',
      input: collected.input,
    };
  } catch (error) {
    return { value: null, detail: {}, sampleCount: 0, note: error.message };
  }
}

/**
 * 计算运营指标基线对照。
 * @param {object} options
 * @param {string} [options.sceneCode] 场景过滤，空表示平台级
 * @param {number|string} [options.operatorCount] 运维人数，缺省读 OPS_OPERATOR_COUNT
 * @param {string} [options.observeStart] 观察期开始，缺省近 30 天
 * @param {string} [options.observeEnd] 观察期结束，缺省当前
 * @param {string} [options.baselineStart] 基线期开始，与 baselineEnd 同时提供才生效
 * @param {string} [options.baselineEnd] 基线期结束
 */
async function computeOperationsBaseline(options = {}) {
  const sceneCode = options.sceneCode || null;
  const operatorCount = options.operatorCount;
  const now = new Date();
  const observeEnd = normalizeBoundary(
    options.observeEnd,
    formatNow(new Date(now.getTime() + 1000)),
  );
  const observeStart = normalizeBoundary(
    options.observeStart,
    formatNow(new Date(now.getTime() - 30 * DAY_MS)),
  );
  const hasBaseline = Boolean(options.baselineStart && options.baselineEnd);
  const baseline = hasBaseline
    ? {
        start: normalizeBoundary(options.baselineStart, options.baselineStart),
        end: normalizeBoundary(options.baselineEnd, options.baselineEnd),
      }
    : null;

  const definitions = await loadMetricDefinitions();
  const metrics = [];

  for (const definition of definitions) {
    const code = definition.metric_code;
    const calcCode = definition.calc_code;
    const ctx = {
      start: observeStart,
      end: observeEnd,
      sceneCode,
      baseline,
      operatorCount,
    };
    const computed = await computeValue(calcCode, ctx);
    let note = computed.note || '';

    let baselineValue = null;
    if (code === 'M-02' && baseline) {
      const base = await computeValue(calcCode, {
        start: baseline.start,
        end: baseline.end,
        sceneCode,
        operatorCount,
      });
      baselineValue = base.value;
      if (baselineValue !== null) note = `${note ? `${note}；` : ''}基线期 ${baselineValue}`;
    }

    if (SNAPSHOT_ONLY.has(code)) {
      note = '机柜/人数为当前快照，缺少历史基线档案，提升类目标暂不判定';
    } else if (BASELINE_DEPENDENT.has(code) && !baseline) {
      note = `${note ? `${note}；` : ''}缺少基线期对照，暂不判定`;
    }

    const { pass } = SNAPSHOT_ONLY.has(code)
      ? { pass: null }
      : evaluateTarget(code, computed.value, computed.detail, baselineValue);

    metrics.push({
      code,
      name: definition.metric_name,
      calcCode,
      target: definition.target_text,
      value: computed.value,
      baselineValue,
      detail: computed.detail,
      sampleCount: computed.sampleCount,
      pass,
      note,
    });
  }

  const [baselineL, observeL] = await Promise.all([
    baseline
      ? computeOperationsMetrics({
          sceneCode,
          start: baseline.start,
          end: baseline.end,
        })
      : Promise.resolve(null),
    computeOperationsMetrics({
      sceneCode,
      start: observeStart,
      end: observeEnd,
    }),
  ]);

  const computedMetrics = metrics.filter((item) => item.value !== null);
  const passed = metrics.filter((item) => item.pass === true);
  const failed = metrics.filter((item) => item.pass === false);

  return {
    generatedAt: formatNow(),
    sceneCode,
    baseline: baseline ? { start: baseline.start, end: baseline.end, l: baselineL } : null,
    observe: { start: observeStart, end: observeEnd, l: observeL },
    metrics,
    summary: {
      total: metrics.length,
      computed: computedMetrics.length,
      passed: passed.length,
      failed: failed.length,
      undetermined: metrics.filter((item) => item.pass === null).length,
    },
  };
}

module.exports = { computeOperationsBaseline, normalizeBoundary };
