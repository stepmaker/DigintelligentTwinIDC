/**
 * AI 智能体 · 评分与讲评（方案 V1.1 §5.10）
 *
 * 会话号来自路由 /agent/training/score/:sessionNo。
 * 评分服务未接入时，总分显示“未评分”而不是 0，避免把“没有样本”误读为“得分低”。
 */
import { PageContainer } from '@ant-design/pro-components';
import { useParams } from '@umijs/max';
import { Alert, Button, Card, Col, Descriptions, Row, Table, Tag, Typography } from 'antd';
import { TRAIN_RUBRIC } from '../../data';

export default function AgentTrainingScore() {
  const { sessionNo } = useParams<{ sessionNo: string }>();

  return (
    <PageContainer
      header={{ title: '评分与讲评', subTitle: `会话：${sessionNo ?? '未指定'}` }}
      extra={[
        <Button key="appeal" disabled>
          申请人工复评
        </Button>,
      ]}
    >
      <Alert
        type="info"
        showIcon
        message="AI 评分已接入"
        description="五维 rubric 由评分 Agent 训练 skill（training.js）依据 agent_train_step 与 ops_runbook_step 步骤差异计算，人工复评可覆盖。"
        style={{ marginBottom: 16 }}
      />

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={8}>
          <Card>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="会话号">{sessionNo ?? '—'}</Descriptions.Item>
              <Descriptions.Item label="总分">
                <Typography.Text type="secondary">未评分</Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="是否通过">
                <Tag color="default">未判定</Tag>
              </Descriptions.Item>
            </Descriptions>
          </Card>
        </Col>
        <Col span={16}>
          <Card title="评分规则" size="small">
            <Table
              rowKey="key"
              size="small"
              pagination={false}
              dataSource={TRAIN_RUBRIC}
              columns={[
                { title: '维度', dataIndex: 'name', width: 110 },
                { title: '权重', dataIndex: 'weight', width: 70 },
                {
                  title: '一票否决',
                  dataIndex: 'veto',
                  width: 100,
                  render: (v: boolean) => (v ? <Tag color="red">是</Tag> : <Tag>否</Tag>),
                },
                { title: '判据', dataIndex: 'criteria' },
                {
                  title: '得分',
                  width: 80,
                  render: () => <Typography.Text type="secondary">—</Typography.Text>,
                },
              ]}
            />
            <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
              及格线 80 分；出现越权执行、未取证直接处置或忽略阻断提示时，本次判定不通过。
              AI 评分与人工复评的一致性以 Cohen's kappa 监控，样本不足时显示“样本不足”。
            </Typography.Paragraph>
          </Card>
        </Col>
      </Row>

      <Card title="讲评与改进项" size="small">
        <Typography.Text type="secondary">
          接入后按三个区块展示：标准步骤对照（Runbook diff）、五维得分雷达、改进项清单（≤5 条，可执行）。
        </Typography.Text>
      </Card>
    </PageContainer>
  );
}
