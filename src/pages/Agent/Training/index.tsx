/**
 * AI 智能体 · 实训学习地图（方案 V1.1 §5.10）
 *
 * 当前沙盘库、陪练服务与评分服务均未接入：页面只呈现课程结构与隔离要求，
 * 不生成任何成绩、通过率、排名或证书数字，避免出现无来源的“已通过”状态。
 */
import { PageContainer } from '@ant-design/pro-components';
import { history } from '@umijs/max';
import { Alert, Button, Card, Col, Row, Statistic, Table, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { getTrainCourses, getTrainScenarios, type TrainCourse, type TrainScenario } from '@/services/agent';
import { TRAIN_ISOLATION, TRAIN_RUBRIC, TRAINING_AGENTS } from '../data';

export default function AgentTraining() {
  const [courses, setCourses] = useState<TrainCourse[]>([]);
  const [scenarios, setScenarios] = useState<TrainScenario[]>([]);

  useEffect(() => {
    getTrainCourses().then(setCourses).catch(() => {});
    getTrainScenarios().then(setScenarios).catch(() => {});
  }, []);
  return (
    <PageContainer
      header={{ title: '实训学习地图', subTitle: '课程—沙盘演练—评分讲评—知识沉淀（后端已接入）' }}
    >
      <Alert
        type="info"
        showIcon
        message="实训后端已接入"
        description={`后端 /train 运行可用：${courses.length} 门课程 / ${scenarios.length} 个情景 / ${scenarios.filter(s => s.status === 'published').length} 已发布。沙盘库 _train 独立，实训数据不进入 ops_model_eval。`}
        style={{ marginBottom: 16 }}
      />

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={6}>
          <Card>
            <Statistic title="课程总数" value={courses.length} suffix="门" />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title="情景总数" value={scenarios.length} suffix="个" />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic title="已发布情景" value={scenarios.filter(s => s.status === 'published').length} suffix="个" />
          </Card>
        </Col>
        <Col span={6}>
          <Card>
            <Statistic
              title="实训 Agent"
              value={TRAINING_AGENTS.length}
              suffix="类"
            />
          </Card>
        </Col>
      </Row>

      <Card title="后端课程与情景映射（真实数据）" style={{ marginBottom: 16 }}>
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          loading={courses.length === 0}
          dataSource={courses.map(c => ({
            ...c,
            scenario_count: scenarios.filter(s => s.course_id === c.id).length,
          }))}
          columns={[
            { title: '课程编号', dataIndex: 'course_code', width: 120 },
            { title: '课程名称', dataIndex: 'title' },
            { title: '难度', dataIndex: 'difficulty', width: 80 },
            { title: '情景数', dataIndex: 'scenario_count', width: 80 },
            { title: '状态', dataIndex: 'status', width: 100, render: (v: string) => (
              <Tag color={v === 'published' ? 'green' : v === 'draft' ? 'gold' : 'default'}>{v}</Tag>
            ) },
            {
              title: '操作',
              width: 120,
              render: (_: unknown, c: TrainCourse) => (
                <Button type="link" size="small" onClick={() => history.push('/agent/training/play')}>
                  进入演练
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Card title="隔离与命名空间" style={{ marginBottom: 16 }}>
        <Table
          rowKey="key"
          size="small"
          pagination={false}
          dataSource={TRAIN_ISOLATION}
          columns={[
            { title: '隔离项', dataIndex: 'item', width: 120 },
            { title: '约束规则', dataIndex: 'rule' },
            {
              title: '状态',
              dataIndex: 'status',
              width: 120,
              render: (v: string) => {
                const map: Record<string, string> = { '未接入': 'default', '已约定': 'blue', '已启用': 'green' };
                return <Tag color={map[v] || 'default'}>{v}</Tag>;
              },
            },
          ]}
        />
      </Card>

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={14}>
          <Card title="实训 Agent 职责与约束" size="small">
            <Table
              rowKey="key"
              size="small"
              pagination={false}
              dataSource={TRAINING_AGENTS}
              columns={[
                { title: '编号', dataIndex: 'code', width: 60 },
                { title: '角色', dataIndex: 'name', width: 150 },
                { title: '职责', dataIndex: 'duty' },
                {
                  title: '阶段',
                  dataIndex: 'phase',
                  width: 80,
                  render: (v: string) => {
                    const map: Record<string, { label: string; color: string }> = {
                      P1: { label: '试点', color: 'blue' },
                      P2: { label: '补齐', color: 'gold' },
                      P3: { label: '扩展', color: 'cyan' },
                      P4: { label: '运营', color: 'purple' },
                    };
                    const m = map[v] || { label: v, color: 'default' };
                    return <Tag color={m.color}>{m.label}</Tag>;
                  },
                },
              ]}
            />
          </Card>
        </Col>
        <Col span={10}>
          <Card title="五维评分模型（总分 100，及格 80）" size="small">
            <Table
              rowKey="key"
              size="small"
              pagination={false}
              dataSource={TRAIN_RUBRIC}
              columns={[
                { title: '维度', dataIndex: 'name', width: 100 },
                { title: '权重', dataIndex: 'weight', width: 60 },
                {
                  title: '一票否决',
                  dataIndex: 'veto',
                  width: 90,
                  render: (v: boolean) => (v ? <Tag color="red">是</Tag> : <Tag>否</Tag>),
                },
                { title: '判据', dataIndex: 'criteria' },
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Card title="沙盘隔离约定" size="small">
        <Table
          rowKey="key"
          size="small"
          pagination={false}
          dataSource={TRAIN_ISOLATION}
          columns={[
            { title: '项', dataIndex: 'item', width: 120 },
            { title: '约束', dataIndex: 'rule' },
            {
              title: '状态',
              dataIndex: 'status',
              width: 90,
              render: () => <Tag color="default">未接入</Tag>,
            },
          ]}
        />
      </Card>
    </PageContainer>
  );
}
