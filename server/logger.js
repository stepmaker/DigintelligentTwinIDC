/**
 * 统一日志（P3-1）
 *
 * 能力：
 *   1. 级别：debug < info < warn < error，由 LOG_LEVEL 控制（默认 info）；
 *   2. 格式：LOG_FORMAT=json 时输出单行 JSON，默认纯文本；
 *   3. 采样合并：同一 key（默认 `${level}:${message}`）在 LOG_SAMPLE_WINDOW_MS（默认 60s）内
 *      只输出一次，窗口内被合并的条数在下一次输出时附带 `sampled=N`；
 *   4. 附加上下文：createLogger({ module, traceId }) 输出 module / traceId 字段。
 *
 * 使用：
 *   const logger = createLogger({ module: 'ops-scheduler' });
 *   logger.info('任务完成', { taskId: 12 });
 *   logger.once('collect-fail:3', 'warn', '采集失败', { sourceId: 3 });
 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function readLevel(env = process.env) {
  const value = String(env.LOG_LEVEL || 'info').toLowerCase();
  return LEVELS[value] ? value : 'info';
}

function readFormat(env = process.env) {
  return String(env.LOG_FORMAT || 'text').toLowerCase() === 'json' ? 'json' : 'text';
}

function readSampleWindowMs(env = process.env) {
  const parsed = Number.parseInt(env.LOG_SAMPLE_WINDOW_MS, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60000;
}

function serializeError(error) {
  if (!error) return undefined;
  if (typeof error !== 'object') return { message: String(error) };
  return {
    name: error.name,
    message: error.message,
    code: error.code,
    stack: error.stack,
  };
}

/** 采样计数器：key → { lastAt, suppressed }，进程内共享 */
const sampleState = new Map();

function shouldEmit(key, windowMs) {
  if (windowMs <= 0) return { emit: true, suppressed: 0 };
  const now = Date.now();
  const state = sampleState.get(key);
  if (!state) {
    sampleState.set(key, { lastAt: now, suppressed: 0 });
    return { emit: true, suppressed: 0 };
  }
  const elapsed = now - state.lastAt;
  if (elapsed < windowMs) {
    state.suppressed += 1;
    return { emit: false, suppressed: state.suppressed };
  }
  const suppressed = state.suppressed;
  state.lastAt = now;
  state.suppressed = 0;
  return { emit: true, suppressed };
}

/** 供测试重置采样状态 */
function resetLogSampleState() {
  sampleState.clear();
}

function buildEntry(level, message, context, extra) {
  const entry = {
    time: new Date().toISOString(),
    level,
    ...(context.module ? { module: context.module } : {}),
    ...(context.traceId ? { traceId: context.traceId } : {}),
    message: String(message),
  };
  if (extra && Object.keys(extra).length > 0) entry.context = extra;
  return entry;
}

function emit(level, entry, format) {
  const target = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  if (format === 'json') {
    target(JSON.stringify(entry));
    return;
  }
  const prefix = `[${entry.level}]${entry.module ? `[${entry.module}]` : ''}${
    entry.traceId ? `[trace=${entry.traceId}]` : ''
  }`;
  const sampled = entry.sampled ? ` (sampled=${entry.sampled})` : '';
  const contextText =
    entry.context && Object.keys(entry.context).length > 0
      ? ` ${JSON.stringify(entry.context)}`
      : '';
  target(`${prefix} ${entry.message}${sampled}${contextText}`);
}

function createLogger(options = {}) {
  const context = {
    module: options.module || '',
    traceId: options.traceId || '',
  };
  const threshold = LEVELS[options.level || readLevel()];
  const format = options.format || readFormat();
  const sampleWindowMs =
    Number.isFinite(options.sampleWindowMs)
      ? options.sampleWindowMs
      : readSampleWindowMs();

  const log = (level, message, extra) => {
    if (LEVELS[level] < threshold) return;
    const { emit: shouldWrite, suppressed } = shouldEmit(
      `${context.module}|${level}|${message}`,
      sampleWindowMs,
    );
    if (!shouldWrite) return;
    const entry = buildEntry(level, message, context, extra);
    if (suppressed > 0) entry.sampled = suppressed;
    emit(level, entry, format);
  };

  return {
    debug: (message, extra) => log('debug', message, extra),
    info: (message, extra) => log('info', message, extra),
    warn: (message, extra) => log('warn', message, extra),
    error: (message, extra) => log('error', message, extra),
    /** 错误对象自动序列化，避免 JSON.stringify(Error) 丢失堆栈 */
    exception: (message, error, extra) =>
      log('error', message, { ...(extra || {}), error: serializeError(error) }),
    child: (childOptions = {}) =>
      createLogger({
        ...options,
        module: childOptions.module || context.module,
        traceId: childOptions.traceId || context.traceId,
      }),
    /** 采样窗口内的重复日志显式忽略，便于调用方就地使用 */
    once: (key, level, message, extra) => {
      const { emit: shouldWrite, suppressed } = shouldEmit(
        `${context.module}|once|${key}`,
        sampleWindowMs,
      );
      if (!shouldWrite) return;
      const entry = buildEntry(level, message, context, extra);
      if (suppressed > 0) entry.sampled = suppressed;
      emit(level, entry, format);
    },
  };
}

/** 进程级默认 logger */
const logger = createLogger();

module.exports = {
  LEVELS,
  createLogger,
  logger,
  readLevel,
  readFormat,
  readSampleWindowMs,
  resetLogSampleState,
};
