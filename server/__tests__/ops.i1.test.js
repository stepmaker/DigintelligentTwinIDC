/** I1 感知增强纯计算测试：基线、异常时段、日志模板与级别识别。 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const baseline = require('../ops/engines/baseline.js');
const anomaly = require('../ops/engines/anomaly.js');
const logIngest = require('../ops/engines/log-ingest.js');

const at = (day, hour, minute = 0) => new Date(2026, 8, day, hour, minute, 0);

describe('I1 动态基线', () => {
  it('按时段分桶：星期几 + 小时，all 为全时段', () => {
    expect(baseline.bucketKey(at(1, 14), 'hour')).toBe('wd2-h14');
    expect(baseline.bucketKey(at(1, 14), 'day')).toBe('wd2');
    expect(baseline.bucketKey(at(1, 14), 'all')).toBe('all');
    expect(() => baseline.bucketKey(at(1, 14), 'minute')).toThrow('不支持的分桶粒度');
  });

  it('中位数、样本标准差与 EWMA 口径稳定', () => {
    expect(baseline.median([3, 1, 2])).toBe(2);
    expect(baseline.median([4, 1, 3, 2])).toBe(2.5);
    expect(baseline.stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.1381, 4);
    expect(baseline.ewma([10, 20], 0.5).value).toBe(15);
    expect(baseline.ewma([10], 0.3).value).toBe(10);
    expect(() => baseline.ewma([1], 1.5)).toThrow('alpha');
  });

  it('分桶计算产出中位数、EWMA、3σ 上下界与置信度', () => {
    const points = [];
    for (const day of [1, 8, 15, 22, 29]) {
      for (const value of [49, 50, 51]) points.push({ time: at(day, 14), value });
    }
    const { buckets, fallback } = baseline.computeBaselines(points, { granularity: 'hour', sigma: 3 });
    const bucket = buckets.find((item) => item.bucketKey === 'wd2-h14');
    expect(bucket.sampleCount).toBe(15);
    expect(bucket.median).toBe(50);
    expect(bucket.upper).toBeGreaterThan(50);
    expect(bucket.lower).toBeLessThan(50);
    expect(bucket.minSamplesMet).toBe(true);
    expect(bucket.confidence).toBeGreaterThan(0.6);
    expect(fallback.bucketKey).toBe('all');
  });

  it('标准差为 0 时使用兜底标准差，避免微小波动被判为无穷偏离', () => {
    const points = Array.from({ length: 10 }, (_, index) => ({ time: at(1, 10, index), value: 100 }));
    const { buckets } = baseline.computeBaselines(points, { granularity: 'hour' });
    const evaluation = baseline.evaluateValue(100.5, buckets[0]);
    expect(evaluation.isAnomaly).toBe(false);
    expect(Number.isFinite(evaluation.zScore)).toBe(true);
  });

  it('样本不足的桶不产出异常', () => {
    const { buckets } = baseline.computeBaselines(
      [{ time: at(1, 9), value: 10 }, { time: at(1, 9), value: 10 }],
      { granularity: 'hour', minSamples: 5 },
    );
    const evaluation = baseline.evaluateValue(100, buckets[0]);
    expect(evaluation.isAnomaly).toBe(false);
    expect(evaluation.reason).toBe('insufficient-samples');
  });

  it('超出 3σ 边界判定异常并给出严重级别与置信度', () => {
    const base = {
      bucketKey: 'wd2-h14',
      sampleCount: 50,
      median: 100,
      std: 5,
      sigma: 3,
      upper: 115,
      lower: 85,
      confidence: 0.9,
      matched: 'bucket',
    };
    const critical = baseline.evaluateValue(135, base);
    expect(critical.isAnomaly).toBe(true);
    expect(critical.severity).toBe('critical');
    expect(critical.confidence).toBeGreaterThanOrEqual(0.85);
    expect(baseline.evaluateValue(110, base).isAnomaly).toBe(false);
    expect(baseline.evaluateValue(80, base).severity).toBe('warning');
    expect(baseline.evaluateValue(70, base).severity).toBe('critical');
  });

  it('精确桶缺失时回退到 all 基线并标注来源', () => {
    const selected = baseline.selectBaseline(
      [{ bucketKey: 'all', median: 1, sampleCount: 10, confidence: 0.5, std: 1, sigma: 3, upper: 4, lower: -2 }],
      'wd2-h14',
    );
    expect(selected.matched).toBe('fallback');
  });
});

describe('I1 异常时段合并', () => {
  it('连续异常合并为一个时段，间隔超过断点则拆分', () => {
    const mk = (date, value, isAnomaly, z = 5) => ({
      time: date,
      value,
      evaluation: {
        isAnomaly,
        severity: isAnomaly ? 'major' : null,
        zScore: isAnomaly ? z : 0,
        confidence: isAnomaly ? 0.9 : 0,
        baselineValue: 50,
        upper: 55,
        lower: 45,
      },
    });
    const points = [
      mk(at(1, 10, 0), 60, true, 5),
      mk(at(1, 10, 1), 62, true, 6),
      mk(at(1, 10, 2), 61, true, 5.5),
      mk(at(1, 10, 3), 50, false),
      mk(at(1, 12, 0), 70, true),
    ];
    const episodes = anomaly.mergeEpisodes(points, { gapSec: 600, minDurationSec: 120 });
    expect(episodes).toHaveLength(1);
    expect(episodes[0].durationSec).toBe(120);
    expect(episodes[0].pointCount).toBe(3);
    expect(episodes[0].peak.value).toBe(62);
  });

  it('持续时长不足的瞬时毛刺被丢弃', () => {
    const episodes = anomaly.mergeEpisodes(
      [{ time: at(1, 10), value: 99, evaluation: { isAnomaly: true, severity: 'warning', zScore: 3.2, confidence: 0.7 } }],
      { minDurationSec: 300 },
    );
    expect(episodes).toHaveLength(0);
  });

  it('合并时提升严重级别并保留峰值证据', () => {
    const mk = (minute, severity, z) => ({
      time: at(1, 10, minute),
      value: 60 + minute,
      evaluation: { isAnomaly: true, severity, zScore: z, confidence: 0.8, baselineValue: 50, upper: 55, lower: 45 },
    });
    const episodes = anomaly.mergeEpisodes(
      [mk(0, 'warning', 3.2), mk(5, 'critical', 6.4), mk(10, 'major', 4.8)],
      { gapSec: 600, minDurationSec: 300 },
    );
    expect(episodes[0].severity).toBe('critical');
    expect(episodes[0].peak.zScore).toBe(6.4);
    expect(anomaly.buildEvidence(episodes[0]).baseline.value).toBe(50);
  });

  it('detectAnomalies 过滤低置信度异常', () => {
    const baselines = [
      { bucketKey: 'all', sampleCount: 20, median: 50, std: 5, sigma: 3, upper: 65, lower: 35, confidence: 0.4 },
    ];
    const points = [
      { time: at(1, 10, 0), value: 80 },
      { time: at(1, 10, 1), value: 50 },
    ];
    const result = anomaly.detectAnomalies(points, baselines, {
      granularity: 'hour',
      minSamples: 5,
      minConfidence: 0.6,
      minDurationSec: 0,
    });
    expect(result.anomalousPoints).toBe(0);
    expect(result.episodes).toHaveLength(0);
  });
});

describe('I1 日志接入', () => {
  it('解析 RFC3164 syslog 行', () => {
    const parsed = logIngest.parseSyslogLine(
      'Nov 26 10:00:01 srv-01 kernel[12]: Link down detected on eth0',
      at(1, 10),
    );
    expect(parsed.host).toBe('srv-01');
    expect(parsed.app).toBe('kernel');
    expect(parsed.pid).toBe(12);
    expect(parsed.message).toContain('Link down');
    expect(parsed.time.getMonth()).toBe(10);
  });

  it('模板提取将 IP、端口、数字等易变片段归一', () => {
    const a = logIngest.extractTemplate('Connection to 10.0.0.12:3306 failed after 3 retries');
    const b = logIngest.extractTemplate('Connection to 10.0.0.99:3307 failed after 8 retries');
    expect(a).toBe(b);
    expect(a).toContain('<ip>');
    expect(a).toContain('<num>');
    expect(logIngest.templateKey(a)).toHaveLength(32);
  });

  it('关键字识别级别并保留命中词', () => {
    expect(logIngest.detectLevel('Kernel panic - not syncing')).toEqual({ level: 'critical', keyword: 'kernel panic' });
    expect(logIngest.detectLevel('request timeout')).toEqual({ level: 'major', keyword: 'timeout' });
    expect(logIngest.detectLevel('retry scheduled')).toEqual({ level: 'warning', keyword: 'retry' });
    expect(logIngest.detectLevel('service started')).toEqual({ level: 'info', keyword: null });
  });

  it('日志关联 CI：优先管理 IP，其次资产名', () => {
    const assets = [
      { assetId: 'A-1', assetName: 'db-server', ip: '10.0.0.12' },
      { assetId: 'A-2', assetName: 'web-server', ip: '10.0.0.13' },
    ];
    expect(logIngest.resolveAssetId('10.0.0.13 disk error', assets)).toBe('A-2');
    expect(logIngest.resolveAssetId('db-server disk error', assets)).toBe('A-1');
    expect(logIngest.resolveAssetId('unknown host', assets)).toBeNull();
  });

  it('buildLogEvent 归一输出并保持去重哈希稳定', () => {
    const event = logIngest.buildLogEvent('Nov 26 10:00:01 srv-01 nginx[1]: upstream timeout 100ms', {
      sourceType: 'syslog',
      reference: at(1, 10),
      assets: [{ assetId: 'A-1', assetName: 'srv-01', ip: '10.0.0.12' }],
    });
    expect(event.level).toBe('major');
    expect(event.assetId).toBe('A-1');
    expect(event.rawHash).toHaveLength(64);
    const repeated = logIngest.buildLogEvent('Nov 26 10:00:01 srv-01 nginx[1]: upstream timeout 100ms', {
      sourceType: 'syslog',
      reference: at(2, 10),
      assets: [],
    });
    expect(repeated.rawHash).toBe(event.rawHash);
    expect(() => logIngest.buildLogEvent('   ', { sourceType: 'manual' })).toThrow('不能为空');
  });
});
