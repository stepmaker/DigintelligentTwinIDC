/** A4 评估漂移聚合与审计回溯纯函数单元测试（不依赖 MySQL） */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const evaluateEngine = require('../algo/engines/evaluate.js');
const auditEngine = require('../algo/engines/audit.js');
const evaluateModule = require('../algo/modules/evaluate.js');

describe('A4 评估聚合边界', () => {
  it('空集合返回 hasData=false 且指标为 null，不伪造 0', () => {
    const summary = evaluateEngine.summarizeEvaluations([]);
    expect(summary.hasData).toBe(false);
    expect(summary.evalCount).toBe(0);
    expect(summary.modelCount).toBe(0);
    expect(summary.sampleCount).toBe(0);
    expect(summary.latestAt).toBeNull();
    expect(summary.metrics.accuracy).toBeNull();
    expect(summary.metrics.latencyMs).toBeNull();
  });

  it('单版本单条评估直接取原值', () => {
    const summary = evaluateEngine.summarizeEvaluations([
      {
        model_id: 1,
        accuracy: 0.92,
        recall: 0.88,
        false_positive_rate: 0.05,
        latency_ms: 120,
        sample_count: 500,
        create_time: '2026-12-09 08:00:00',
      },
    ]);
    expect(summary.hasData).toBe(true);
    expect(summary.evalCount).toBe(1);
    expect(summary.modelCount).toBe(1);
    expect(summary.sampleCount).toBe(500);
    expect(summary.metrics.accuracy).toBe(0.92);
    expect(summary.metrics.falsePositiveRate).toBe(0.05);
    expect(summary.latestAt).toBe('2026-12-09 08:00:00');
  });

  it('多版本多次评估按非空值求均值，并统计去重模型数', () => {
    const summary = evaluateEngine.summarizeEvaluations([
      { model_id: 1, accuracy: 0.9, recall: null, latency_ms: 100, sample_count: 100, create_time: '2026-12-08 10:00:00' },
      { model_id: 1, accuracy: 0.8, recall: 0.7, latency_ms: 200, sample_count: 50, create_time: '2026-12-09 10:00:00' },
      { model_id: 2, accuracy: 0.7, recall: 0.6, latency_ms: 300, sample_count: 20, create_time: '2026-12-09 11:00:00' },
    ]);
    expect(summary.evalCount).toBe(3);
    expect(summary.modelCount).toBe(2);
    expect(summary.sampleCount).toBe(170);
    expect(summary.metrics.accuracy).toBeCloseTo(0.8);
    expect(summary.metrics.recall).toBeCloseTo(0.65);
    expect(summary.metrics.latencyMs).toBeCloseTo(200);
    expect(summary.latestAt).toBe('2026-12-09 11:00:00');
  });
});

describe('A4 漂移与再训练聚合', () => {
  it('漂移计数与“需重跑门禁”仅统计 drift', () => {
    const summary = evaluateEngine.summarizeDrift([
      { status: 'ok', total: 3, computed_at: '2026-12-08 10:00:00' },
      { status: 'watch', total: 2, computed_at: '2026-12-09 09:00:00' },
      { status: 'drift', total: 1, computed_at: '2026-12-09 10:00:00' },
      { status: 'insufficient', total: 4, computed_at: '2026-12-09 11:00:00' },
      { status: 'unknown', total: 5 },
    ]);
    expect(summary.total).toBe(15);
    expect(summary.ok).toBe(3);
    expect(summary.watch).toBe(2);
    expect(summary.drift).toBe(1);
    expect(summary.insufficient).toBe(4);
    expect(summary.needsGateRerun).toBe(1);
    expect(summary.latestAt).toBe('2026-12-09 11:00:00');
  });

  it('未知再训练状态不计入明细但计入总数', () => {
    const summary = evaluateEngine.summarizeRetrain([
      { status: 'pending', total: 2 },
      { status: 'published', total: 1 },
      { status: 'legacy', total: 3 },
    ]);
    expect(summary.total).toBe(6);
    expect(summary.pending).toBe(2);
    expect(summary.published).toBe(1);
    expect(summary.cancelled).toBe(0);
  });

  it('drift 标记需重跑门禁并给出提示，insufficient 明示样本不足', () => {
    expect(evaluateEngine.driftGateHint('drift')).toContain('重跑门禁');
    expect(evaluateEngine.driftGateHint('watch')).toContain('关注');
    expect(evaluateEngine.driftGateHint('insufficient')).toContain('不足');
    expect(evaluateEngine.driftGateHint('ok')).toBeNull();
    expect(evaluateEngine.mapDriftRow({ status: 'drift' }).needsGateRerun).toBe(true);
    expect(evaluateEngine.mapDriftRow({ status: 'watch' }).needsGateRerun).toBe(false);
  });

  it('同一模型取最新评估，同一版本取最新漂移', () => {
    const latestEval = evaluateEngine.pickLatestByModel([
      { id: 1, model_id: 9, create_time: '2026-12-08 10:00:00' },
      { id: 2, model_id: 9, create_time: '2026-12-09 10:00:00' },
      { id: 3, model_id: 8, create_time: '2026-12-07 10:00:00' },
    ]);
    expect(latestEval.find((row) => row.model_id === 9).id).toBe(2);
    expect(latestEval).toHaveLength(2);

    const latestDrift = evaluateEngine.pickLatestDriftByModelVersion([
      { id: 1, model_code: 'A', model_version: '1.0.0', computed_at: '2026-12-08 10:00:00' },
      { id: 2, model_code: 'A', model_version: '1.0.0', computed_at: '2026-12-09 10:00:00' },
      { id: 3, model_code: 'A', model_version: '2.0.0', computed_at: '2026-12-07 10:00:00' },
    ]);
    expect(latestDrift.get('A::1.0.0').id).toBe(2);
    expect(latestDrift.get('A::2.0.0').id).toBe(3);
  });
});

describe('A4 时间格式与窗口', () => {
  it('formatDateTime 输出 YYYY-MM-DD HH:mm:ss', () => {
    expect(evaluateEngine.formatDateTime(new Date(2026, 11, 9, 8, 5, 3))).toBe('2026-12-09 08:05:03');
  });

  it('windowStartText 按天数回推', () => {
    const start = evaluateEngine.windowStartText(30, new Date(2026, 11, 9, 0, 0, 0));
    expect(start).toBe('2026-11-09 00:00:00');
  });

  it('窗口天数限制 1～365，非法值回退默认', () => {
    expect(evaluateModule.resolveWindowDays('7')).toBe(7);
    expect(evaluateModule.resolveWindowDays('0')).toBe(30);
    expect(evaluateModule.resolveWindowDays('abc')).toBe(30);
    expect(evaluateModule.resolveWindowDays('9999')).toBe(365);
  });

  it('跳转链接与 /ops 页面保持同源参数', () => {
    const links = evaluateEngine.buildOpsLinks({ algoCode: 'S05-CAP' });
    expect(links.opsModel).toContain('/ops/model?modelCode=S05-CAP');
    expect(links.opsAdaptive).toContain('/ops/adaptive?modelCode=S05-CAP');
    expect(links.gate).toContain('/algorithm/gate?algoCode=S05-CAP');
  });
});

describe('A4 CSV 转义与审计字段白名单', () => {
  it('逗号、双引号、换行均被安全转义', () => {
    expect(auditEngine.escapeCsvCell('a,b')).toBe('"a,b"');
    expect(auditEngine.escapeCsvCell('a"b')).toBe('"a""b"');
    expect(auditEngine.escapeCsvCell('a\nb')).toBe('"a\nb"');
    expect(auditEngine.escapeCsvCell(null)).toBe('""');
    expect(auditEngine.escapeCsvCell(0)).toBe('"0"');
  });

  it('导出内容以 UTF-8 BOM 开头并含中文表头', () => {
    const csv = auditEngine.buildAuditCsv([
      {
        id: 1,
        operator: 'admin',
        roleCode: 'admin',
        action: 'create',
        resource: 'gate-runs',
        method: 'POST',
        path: '/api/algo/v1/gate-runs',
        result: 'success',
        errorCode: null,
        ip: '127.0.0.1',
        costMs: 12,
        requestId: 'trace-1',
        createTime: '2026-12-09 08:00:00',
      },
    ]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"操作人"');
    expect(csv).toContain('"admin"');
    expect(csv).toContain('"2026-12-09 08:00:00"');
  });

  it('字段白名单丢弃未知列并转换耗时', () => {
    const mapped = auditEngine.mapAuditRow({
      id: 1,
      operator: 'admin',
      cost_ms: '15',
      password: 'should-not-leak',
      secret: 'x',
    });
    expect(mapped.operator).toBe('admin');
    expect(mapped.costMs).toBe(15);
    expect(mapped).not.toHaveProperty('password');
    expect(mapped).not.toHaveProperty('secret');
    expect(mapped.path).toBeNull();
  });

  it('时间参数校验与结束日期次日零点换算', () => {
    expect(auditEngine.normalizeDateTime('2026-12-09')).toBe('2026-12-09');
    expect(auditEngine.normalizeDateTime('2026-12-09 08:00:00')).toBe('2026-12-09 08:00:00');
    expect(auditEngine.normalizeDateTime('2026/12/09')).toBeNull();
    expect(auditEngine.endDateExclusive('2026-12-09')).toBe('2026-12-10 00:00:00');
    expect(auditEngine.endDateExclusive('2026-12-09 08:00:00')).toBeNull();
  });
});
