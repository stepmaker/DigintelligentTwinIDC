/**
 * P3-1 日志能力测试：级别过滤 / JSON 格式 / 60s 采样合并 / 异常序列化
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLogger,
  resetLogSampleState,
} from '../logger.js';

beforeEach(() => {
  resetLogSampleState();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('日志级别', () => {
  it('低于配置级别的日志不输出', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logger = createLogger({ module: 'test', level: 'warn', sampleWindowMs: 0 });

    logger.debug('debug 不应输出');
    logger.info('info 不应输出');
    logger.warn('warn 应输出');
    logger.error('error 应输出');

    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0][0])).toContain('warn 应输出');
  });
});

describe('日志格式', () => {
  it('LOG_FORMAT=json 时输出可解析的 JSON', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const logger = createLogger({
      module: 'test',
      level: 'debug',
      format: 'json',
      sampleWindowMs: 0,
    });

    logger.info('采集完成', { taskId: 7 });
    const entry = JSON.parse(String(logSpy.mock.calls[0][0]));
    expect(entry).toMatchObject({
      level: 'info',
      module: 'test',
      message: '采集完成',
      context: { taskId: 7 },
    });
    expect(entry.time).toBeTruthy();
  });

  it('exception 会序列化错误对象（保留 code 与堆栈）', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logger = createLogger({
      module: 'test',
      level: 'debug',
      format: 'json',
      sampleWindowMs: 0,
    });
    const error = Object.assign(new Error('连接失败'), { code: 'ECONNREFUSED' });

    logger.exception('数据库异常', error);
    const entry = JSON.parse(String(errorSpy.mock.calls[0][0]));
    expect(entry.context.error).toMatchObject({
      name: 'Error',
      message: '连接失败',
      code: 'ECONNREFUSED',
    });
    expect(entry.context.error.stack).toBeTruthy();
  });
});

describe('采样合并', () => {
  it('60s 内相同消息只输出一次，窗口结束后附带 sampled 数量', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const logger = createLogger({
      module: 'test',
      level: 'debug',
      format: 'json',
      sampleWindowMs: 60000,
    });

    logger.warn('采集失败');
    logger.warn('采集失败');
    logger.warn('采集失败');
    expect(warnSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(61000);
    logger.warn('采集失败');
    expect(warnSpy).toHaveBeenCalledTimes(2);
    const entry = JSON.parse(String(warnSpy.mock.calls[1][0]));
    expect(entry.sampled).toBe(2);
  });

  it('不同模块或不同消息分别计数，不互相抑制', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const a = createLogger({ module: 'a', level: 'debug', sampleWindowMs: 60000 });
    const b = createLogger({ module: 'b', level: 'debug', sampleWindowMs: 60000 });

    a.info('同一消息');
    b.info('同一消息');
    a.info('另一条消息');
    expect(logSpy).toHaveBeenCalledTimes(3);
  });
});
