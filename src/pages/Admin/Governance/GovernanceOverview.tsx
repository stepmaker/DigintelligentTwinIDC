import { PageContainer } from '@ant-design/pro-components';
import { Alert, Button, Card, Col, Progress, Row, Space, Statistic, Tag, Typography, message } from 'antd';
import { useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  getSystematizationOverview,
  QUALITY_DIMENSION_OPTIONS,
  type SystematizationOverview,
} from '@/services/governance/systematization';

const LEVELS = ['L1', 'L2', 'L3', 'L4'];
const LEVEL_LABEL: Record<string, string> = { L1: 'L1 公开', L2: 'L2 内部', L3: 'L3 敏感', L4: 'L4 核心' };
const LEVEL_COLOR: Record<string, string> = { L1: 'green', L2: 'blue', L3: 'orange', L4: 'red' };

const ENTRY_LINKS = [
  { label: '数据资产目录', href: '/governance/system/asset-catalog' },
  { label: '数据服务目录与 SLA', href: '/governance/system/service-catalog' },
  { label: '数据分类分级', href: '/governance/system/classification' },
  { label: '生命周期归档', href: '/governance/system/lifecycle' },
  { label: '质量责任人与整改', href: '/governance/system/quality-owner' },
];

const GovernanceOverview: React.FC = () => {
  useGovernanceIdentity();
  const [overview, setOverview] = useState<SystematizationOverview | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    getSystematizationOverview()
      .then(setOverview)
      .catch((error) => message.error((error as Error).message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <PageContainer subTitle="GB/T 43208.2 治理体系化：顶层设计、生命周期、质量六性、资产服务、安全分级">
      <Alert
        type="info"
        showIcon
        message="治理体系化补齐"
        description="治理规划对齐 IT 战略与运维规划；决策/管理/执行三层职能；技术/应用/安全三视图；生命周期覆盖传输、维护、退役、归档恢复与抽检验证；质量六性含时效性与可访问性并绑定责任人整改闭环。"
        style={{ marginBottom: 16 }}
      />

      <Row gutter={[16, 16]}>
        <Col xs={12} md={8} lg={4}>
          <Card loading={loading}>
            <Statistic title="数据资产" value={overview?.dataAsset.total ?? 0} suffix="项" />
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={loading}>
            <Statistic title="数据服务" value={overview?.service.total ?? 0} suffix="项" />
            <Typography.Text type="secondary">在线 {overview?.service.online ?? 0} · 有 SLA {overview?.service.withSla ?? 0}</Typography.Text>
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={loading}>
            <Statistic title="分类分级条目" value={overview?.dataClass.total ?? 0} suffix="条" />
            <Typography.Text type="secondary">敏感 {overview?.dataClass.sensitive ?? 0}</Typography.Text>
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={loading}>
            <Statistic title="生命周期归档" value={overview?.lifecycle.total ?? 0} suffix="条" />
            <Typography.Text type="secondary">退役/归档 {overview?.lifecycle.retired ?? 0}</Typography.Text>
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={loading}>
            <Statistic title="质量责任人" value={overview?.qualityOwner.total ?? 0} suffix="人" />
          </Card>
        </Col>
        <Col xs={12} md={8} lg={4}>
          <Card loading={loading}>
            <Statistic title="待完成整改" value={overview?.remediation.open ?? 0} suffix="项" valueStyle={{ color: (overview?.remediation.open ?? 0) > 0 ? '#fa8c16' : '#52c41a' }} />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={8}>
          <Card title="三层治理职能" size="small">
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              <div>
                <Tag color="magenta">决策层</Tag>
                <Typography.Text>数据治理委员会：审定治理规划、数据标准与重大数据事项</Typography.Text>
              </div>
              <div>
                <Tag color="geekblue">管理层</Tag>
                <Typography.Text>数据治理办公室：制定标准、编制资产/服务目录、组织质量与安全评审</Typography.Text>
              </div>
              <div>
                <Tag color="cyan">执行层</Tag>
                <Typography.Text>数据管家与质量责任人：采集、清洗、校验、整改与归档</Typography.Text>
              </div>
            </Space>
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card title="三视图与评估机制" size="small">
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              <div>
                <Tag color="blue">技术视图</Tag>
                <Typography.Text>元数据、血缘、数据标准与建模</Typography.Text>
              </div>
              <div>
                <Tag color="green">应用视图</Tag>
                <Typography.Text>资产目录、服务目录、SLA 与调用度量</Typography.Text>
              </div>
              <div>
                <Tag color="red">安全视图</Tag>
                <Typography.Text>分类分级、敏感识别、脱敏策略与风险监测</Typography.Text>
              </div>
              <Typography.Text type="secondary">评估机制：月度质量整改 + 季度治理评审 + 年度路线图复盘</Typography.Text>
            </Space>
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card title="数据分级分布" size="small">
            {LEVELS.map((level) => {
              const value = overview?.dataClass.byLevel[level] ?? 0;
              const total = overview?.dataClass.total ?? 0;
              return (
                <div key={level} style={{ marginBottom: 8 }}>
                  <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                    <Tag color={LEVEL_COLOR[level]}>{LEVEL_LABEL[level]}</Tag>
                    <Typography.Text>{value} 条</Typography.Text>
                  </Space>
                  <Progress percent={total > 0 ? Math.round((value / total) * 100) : 0} showInfo={false} strokeColor={LEVEL_COLOR[level] === 'red' ? '#ff4d4f' : undefined} />
                </div>
              );
            })}
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={12}>
          <Card title="质量六性责任覆盖" size="small">
            <Space wrap>
              {QUALITY_DIMENSION_OPTIONS.map((item) => {
                const count = overview?.qualityOwner.byDimension[item.value] ?? 0;
                return (
                  <Tag key={item.value} color={count > 0 ? 'green' : 'default'}>
                    {item.label}：{count} 人
                  </Tag>
                );
              })}
            </Space>
            <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
              六性包含规范性、完整性、准确性、一致性、时效性、可访问性；责任人按「实体 + 维度」唯一绑定，月度整改记录留痕。
            </Typography.Paragraph>
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title="数据资产分级" size="small">
            <Space wrap>
              {LEVELS.map((level) => (
                <Tag key={level} color={LEVEL_COLOR[level]}>
                  {LEVEL_LABEL[level]}：{overview?.dataAsset.byLevel[level] ?? 0}
                </Tag>
              ))}
            </Space>
            <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
              资源到资产需明确责任人、确权范围与估值要素（成本法/市场法/收益法）。
            </Typography.Paragraph>
          </Card>
        </Col>
      </Row>

      <Card title="体系化能力入口" size="small" style={{ marginTop: 16 }}>
        <Space wrap>
          {ENTRY_LINKS.map((item) => (
            <Button key={item.href} href={item.href}>
              {item.label}
            </Button>
          ))}
          <Button type="link" href="/governance/processing/quality">
            质量校验与问题清单
          </Button>
        </Space>
      </Card>
    </PageContainer>
  );
};

export default GovernanceOverview;
