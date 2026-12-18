/**
 * A1 Skill - intent-router 纯函数单元测试（无 DB、无 LLM、100% 确定性）
 *
 * 覆盖关键词路由、等级因子加成、空上下文、中性词、debug 结构等核心规则。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { classifyIntent, INTENT_RULES, HIGH_LEVELS } = require('../agent/skills/intent-router');

describe('A1 intent-router 关键词路由', () => {
  it('summarize 命中：什么情况/摘要/总结 + 温度告警(critical) → confidence>0.3 且 needClarify=true', () => {
    const ctx = {
      userQuestion: '什么情况，帮我摘要一下',
      symptom: '温度告警',
      alertLevel: 'critical',
    };
    const r = classifyIntent(ctx);
    expect(r.intent).toBe('summarize');
    expect(r.confidence).toBeGreaterThan(0.3);
    expect(r.needClarify).toBe(true);
  });

  it('summarize 命中：请帮我总结这条告警', () => {
    const r = classifyIntent({ userQuestion: '请帮我总结这条告警' });
    expect(r.intent).toBe('summarize');
    expect(r.needClarify).toBe(true);
  });

  it('query_asset 命中：机柜 RACK-A-01 上有哪些资产，拓扑如何', () => {
    const r = classifyIntent({ userQuestion: '机柜 RACK-A-01 上有哪些资产，拓扑如何' });
    expect(r.intent).toBe('query_asset');
  });

  it('query_asset 命中：这个设备的型号和机柜位置', () => {
    const r = classifyIntent({ userQuestion: '这个设备的型号和机柜位置' });
    expect(r.intent).toBe('query_asset');
  });

  it('query_knowledge 命中：有没有相关的 runbook 或历史案例', () => {
    const r = classifyIntent({ userQuestion: '有没有相关的 runbook 或历史案例' });
    expect(r.intent).toBe('query_knowledge');
  });

  it('query_knowledge 命中：查一下 SOP 和知识库里的说明', () => {
    const r = classifyIntent({ userQuestion: '查一下 SOP 和知识库里的说明' });
    expect(r.intent).toBe('query_knowledge');
  });
});

describe('A1 intent-router 边界条件', () => {
  it('空 context → intent=unknown', () => {
    const r = classifyIntent(null);
    expect(r.intent).toBe('unknown');
    expect(r.confidence).toBe(0);
    expect(r.needClarify).toBe(true);
  });

  it('全中性词 → intent=unknown', () => {
    const r = classifyIntent({ userQuestion: '今天天气不错 去吃饭吧' });
    expect(r.intent).toBe('unknown');
    expect(r.confidence).toBe(0);
    expect(r.needClarify).toBe(true);
  });
});

describe('A1 intent-router 严重等级加成', () => {
  it('critical 严重等级拉高 confidence 且 levelFactor=0.2', () => {
    const ctx = {
      userQuestion: '帮我看看这个情况',
      symptom: '关键告警',
      alertLevel: 'critical',
    };
    const r = classifyIntent(ctx);
    expect(r.debug.levelFactor).toBe(0.2);
    // 用不同严重等级比较：critical 版本的 confidence 必须高于普通版本
    const normal = classifyIntent({ userQuestion: '帮我看看这个情况', symptom: '关键告警' });
    expect(r.confidence).toBeGreaterThan(normal.confidence);
  });

  it('high_levels 包含 critical/alert/major', () => {
    expect(HIGH_LEVELS).toContain('critical');
    expect(HIGH_LEVELS).toContain('alert');
    expect(HIGH_LEVELS).toContain('major');
  });
});

describe('A1 intent-router debug 结构完整', () => {
  it('debug.matchedHits / debug.ratio / debug.levelFactor 全部存在', () => {
    const r = classifyIntent({
      userQuestion: '请帮我总结一下告警情况',
      alertLevel: 'major',
    });
    expect(r.debug).toBeDefined();
    expect(typeof r.debug.matchedHits).toBe('number');
    expect(typeof r.debug.ratio).toBe('number');
    expect(typeof r.debug.levelFactor).toBe('number');
  });

  it('INTENT_RULES 包含三种意图', () => {
    const intents = INTENT_RULES.map((r) => r.intent).sort();
    expect(intents).toEqual(['query_asset', 'query_knowledge', 'summarize']);
  });
});
