/**
 * AI 智能体 · 沙盘演练（P3）
 *
 * 真实演练流程：
 *   1. 选择情景 → startSession → 拿到题目（GET 不下发 answer）
 *   2. 逐题选择答案 → answerStep → 后端判题
 *   3. finishSession → 展示评分卡
 * 后端 answer 不下发，判题在服务器做（mcq 全等 / multi JSON / text 判空）
 */
import { PageContainer } from '@ant-design/pro-components';
import { useParams } from '@umijs/max';
import { Alert, Button, Card, Descriptions, Empty, Form, Input, Radio, Result, Select, Space, Table, Tag, Typography, message } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import {
  getTrainScenarios,
  startTrainSession,
  answerTrainStep,
  finishTrainSession,
  getTrainSessions,
  type TrainScenario,
  type TrainQuestion,
  type TrainSession,
} from '@/services/agent';
import { TRAIN_HINTS } from '../../data';

type Phase = 'select' | 'playing' | 'done';

export default function AgentTrainingPlay() {
  const { sessionNo } = useParams<{ sessionNo?: string }>();
  const [scenarios, setScenarios] = useState<TrainScenario[]>([]);
  const [phase, setPhase] = useState<Phase>('select');
  const [questions, setQuestions] = useState<TrainQuestion[]>([]);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [stepNo, setStepNo] = useState(0);
  const [answers, setAnswers] = useState<Record<number, unknown>>({}); // questionId → userInput
  const [feedbacks, setFeedbacks] = useState<Record<number, { feedback: string; score_gained: number; score_total: number }>>({});
  const [finishResult, setFinishResult] = useState<{ score_pct: number; pass_flag: boolean; score_total: number; score_gained: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [userId] = useState(() => `student-${Math.floor(Math.random() * 9000 + 1000)}`);
  const [selectedScenarioId, setSelectedScenarioId] = useState<number | null>(null);

  useEffect(() => {
    getTrainScenarios().then((list) => setScenarios(list.filter((s) => s.status === 'published'))).catch(() => {});
  }, []);

  const scenarioId = questions[0]?.scenario_id ?? null;

  const handleStart = async () => {
    if (!selectedScenarioId) {
      message.warning('请先选择情景');
      return;
    }
    setLoading(true);
    try {
      const r = await startTrainSession({ scenarioId: selectedScenarioId, userId, userName: userId });
      setSessionId(r.id);
      setQuestions(r.questions || []);
      setStepNo(0);
      setPhase('playing');
      message.success('演练开始');
    } catch (error) {
      message.error((error as Error).message || '开始失败（可能同一情景 24h 内已达 3 次）');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitAnswer = async () => {
    if (!sessionId) return;
    const q = questions[stepNo];
    if (!q) return;
    const input = answers[q.id];
    if (input === undefined || input === null || input === '') {
      message.warning('请先作答');
      return;
    }
    setLoading(true);
    try {
      const r = await answerTrainStep(sessionId, {
        questionId: q.id,
        stepNo: stepNo + 1,
        userInput: input,
      });
      setFeedbacks((prev) => ({ ...prev, [q.id]: r }));
      if (stepNo < questions.length - 1) {
        setStepNo(stepNo + 1);
      } else {
        // 最后一题，完成会话
        const fin = await finishTrainSession(sessionId);
        setFinishResult(fin);
        setPhase('done');
        message.success(`演练完成，得分 ${fin.score_pct.toFixed(1)}%`);
      }
    } catch (error) {
      message.error((error as Error).message || '提交失败');
    } finally {
      setLoading(false);
    }
  };

  const handleNext = async () => {
    await handleSubmitAnswer();
  };

  const handleRestart = () => {
    setPhase('select');
    setQuestions([]);
    setSessionId(null);
    setStepNo(0);
    setAnswers({});
    setFeedbacks({});
    setFinishResult(null);
  };

  // --- 选择情景阶段 ---
  if (phase === 'select') {
    return (
      <PageContainer
        header={{ title: '沙盘演练', subTitle: sessionNo ? `会话号: ${sessionNo}` : '选择情景开始' }}
      >
        <Card title="开始演练" size="small">
          <Form layout="vertical">
            <Form.Item label="沙盘情景（后端 /train/scenarios 真实数据）">
              <Select
                value={selectedScenarioId ?? undefined}
                loading={scenarios.length === 0}
                placeholder="请选择情景"
                style={{ width: 480 }}
                onChange={(v) => setSelectedScenarioId(v)}
                options={scenarios.map((s) => ({
                  value: s.id,
                  label: `${s.scenario_code} · ${s.title}（满分 ${s.points_total}）`,
                }))}
              />
            </Form.Item>
            <Space>
              <Button type="primary" loading={loading} onClick={handleStart}>
                开始演练
              </Button>
              <Typography.Text type="secondary">同一情景 24h 内最多 3 次（风控规则）</Typography.Text>
            </Space>
          </Form>
        </Card>

        <Card title="陪练提示分级" size="small" style={{ marginTop: 16 }}>
          <Table
            rowKey="key"
            size="small"
            pagination={false}
            dataSource={TRAIN_HINTS}
            columns={[
              { title: '级别', dataIndex: 'level', width: 100, render: (v: string) => <Tag>{v}</Tag> },
              { title: '内容', dataIndex: 'content' },
              { title: '触发条件', dataIndex: 'trigger', width: 300 },
            ]}
          />
        </Card>
      </PageContainer>
    );
  }

  // --- 答题阶段 ---
  const currentQ = questions[stepNo];
  const feedback = currentQ ? feedbacks[currentQ.id] : null;
  const allAnswers = questions.map((q) => feedbacks[q.id]);
  const gained = allAnswers.reduce((s, f) => s + (f?.score_gained ?? 0), 0);
  const total = allAnswers.reduce((s, f) => s + (f?.score_total ?? 0), 0);

  if (phase === 'done' && finishResult) {
    // --- 评分卡阶段 ---
    return (
      <PageContainer header={{ title: '演练完成' }}>
        <Result
          status={finishResult.pass_flag ? 'success' : 'warning'}
          title={finishResult.pass_flag ? '通过' : '未通过'}
          subTitle={`本次得分 ${finishResult.score_pct.toFixed(1)}% （需要 ≥ 60% ）`}
          extra={[
            <Button key="restart" type="primary" onClick={handleRestart}>
              再来一次
            </Button>,
            <Button key="home" onClick={() => window.location.href = '/agent/training'}>
              返回学习地图
            </Button>,
          ]}
        />
        <Card title="答题详情" size="small" style={{ marginTop: 16 }}>
          <Descriptions bordered column={3} size="small">
            <Descriptions.Item label="满分">{finishResult.score_total}</Descriptions.Item>
            <Descriptions.Item label="实得">{finishResult.score_gained}</Descriptions.Item>
            <Descriptions.Item label="得分率">{finishResult.score_pct.toFixed(1)}%</Descriptions.Item>
          </Descriptions>
        </Card>
        <Card title="题目得分明细" size="small" style={{ marginTop: 16 }}>
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={questions.map((q) => ({
              ...q,
              feedback: feedbacks[q.id],
              userInput: answers[q.id],
            }))}
            columns={[
              { title: '#', width: 48, render: (_, __, i) => i + 1 },
              { title: '题目', dataIndex: 'title' },
              { title: '你的答案', dataIndex: 'userInput', width: 200, render: (v) => String(v) || '—' },
              { title: '结果', width: 160, render: (_, r) => (
                r.feedback ? (
                  <Space>
                    <Tag color={r.feedback.score_gained > 0 ? 'green' : 'red'}>
                      {r.feedback.feedback}
                    </Tag>
                    <Typography.Text type="secondary">
                      {r.feedback.score_gained}/{r.feedback.score_total}
                    </Typography.Text>
                  </Space>
                ) : <Typography.Text type="secondary">未提交</Typography.Text>
              ) },
            ]}
          />
        </Card>
      </PageContainer>
    );
  }

  return (
    <PageContainer
      header={{ title: '沙盘演练', subTitle: `情景: ${scenarioId ?? '—'} / 第 ${stepNo + 1} / ${questions.length} 题` }}
    >
      <Card size="small" style={{ marginBottom: 16 }}>
        <Descriptions column={3} size="small" bordered>
          <Descriptions.Item label="会话 ID">{sessionId}</Descriptions.Item>
          <Descriptions.Item label="沙盘库">_train</Descriptions.Item>
          <Descriptions.Item label="用户">{userId}</Descriptions.Item>
          <Descriptions.Item label="已得分">
            <Typography.Text strong>{gained}</Typography.Text> / {total}
          </Descriptions.Item>
          <Descriptions.Item label="步骤">{stepNo + 1} / {questions.length}</Descriptions.Item>
          <Descriptions.Item label="提示">未请求</Descriptions.Item>
        </Descriptions>
      </Card>

      {currentQ && (
        <Card
          title={`题目 #${stepNo + 1} · ${currentQ.question_code} · ${currentQ.point_value} 分`}
          size="small"
          style={{ marginBottom: 16 }}
        >
          <Typography.Paragraph strong style={{ fontSize: 16 }}>{currentQ.title}</Typography.Paragraph>
          {currentQ.source_required && (
            <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
              <Tag>来源</Tag> {currentQ.source_required}
            </Typography.Paragraph>
          )}

          {/* 单选 */}
          {currentQ.question_type === 'mcq' && currentQ.options && (
            <Radio.Group
              value={answers[currentQ.id] ?? null}
              onChange={(e) => setAnswers({ ...answers, [currentQ.id]: e.target.value })}
            >
              <Space direction="vertical">
                {currentQ.options.map((opt, i) => (
                  <Radio key={i} value={opt}>{opt}</Radio>
                ))}
              </Space>
            </Radio.Group>
          )}

          {/* 多选 */}
          {currentQ.question_type === 'multi' && currentQ.options && (
            <Input.TextArea
              placeholder={'输入选项 JSON 数组，例如 ["A", "C"]'}
              rows={3}
              value={answers[currentQ.id] ? JSON.stringify(answers[currentQ.id]) : ''}
              onChange={(e) => {
                try {
                  const v = JSON.parse(e.target.value);
                  setAnswers({ ...answers, [currentQ.id]: v });
                } catch {
                  // 允许用户先打，提交时后端处理
                  setAnswers({ ...answers, [currentQ.id]: e.target.value });
                }
              }}
            />
          )}

          {/* 简答 */}
          {currentQ.question_type === 'text' && (
            <Input.TextArea
              rows={4}
              placeholder="请作答"
              value={(answers[currentQ.id] as string | undefined) ?? ''}
              onChange={(e) => setAnswers({ ...answers, [currentQ.id]: e.target.value })}
            />
          )}

          {/* 反馈 */}
          {feedback && (
            <Alert
              type={feedback.score_gained > 0 ? 'success' : 'error'}
              showIcon
              message={`${feedback.feedback} · 得分 ${feedback.score_gained}/${feedback.score_total}`}
              style={{ marginTop: 16 }}
            />
          )}

          <div style={{ marginTop: 24, textAlign: 'right' }}>
            <Space>
              {stepNo > 0 && !feedbacks[questions[stepNo - 1].id] && (
                <Button onClick={() => setStepNo(stepNo - 1)}>上一题</Button>
              )}
              <Button type="primary" loading={loading} onClick={handleNext}>
                {stepNo === questions.length - 1 ? '提交并完成' : '下一题'}
              </Button>
            </Space>
          </div>
        </Card>
      )}
    </PageContainer>
  );
}
