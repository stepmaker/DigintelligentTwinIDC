import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Radio,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { getAlgoApprovals, reviewAlgoApproval } from '@/services/algo/approval';
import type { AlgoApprovalItem } from '@/services/algo/types';

const RISK_LABELS: Record<number, string> = { 1: '一级（高）', 2: '二级（中）', 3: '三级（低）' };
const RISK_COLORS: Record<number, string> = { 1: 'red', 2: 'orange', 3: 'green' };
const CONCLUSION_LABELS: Record<string, string> = {
  pending: '待复核',
  approved: '已通过',
  rejected: '已拒绝',
  expired: '已过期',
};
const CONCLUSION_COLORS: Record<string, string> = {
  pending: 'processing',
  approved: 'green',
  rejected: 'red',
  expired: 'volcano',
};

function conclusionTag(record: AlgoApprovalItem) {
  if (record.expired && record.conclusion === 'pending') {
    return <Tag color="volcano">已过期</Tag>;
  }
  return (
    <Tag color={CONCLUSION_COLORS[record.conclusion] || 'default'}>
      {CONCLUSION_LABELS[record.conclusion] || record.conclusion}
    </Tag>
  );
}

const AlgorithmApprovalPage: React.FC = () => {
  const access = useAccess();
  const currentUser = useGovernanceIdentity();

  const [tab, setTab] = useState<'pending' | 'all'>('pending');
  const [list, setList] = useState<AlgoApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [reviewTarget, setReviewTarget] = useState<AlgoApprovalItem>();
  const [submitting, setSubmitting] = useState(false);
  const [reviewForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getAlgoApprovals({
        pageSize: 50,
        conclusion: tab === 'pending' ? 'pending' : undefined,
      });
      setList(result.list);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '审批列表加载失败');
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    load();
  }, [load]);

  const openReview = (record: AlgoApprovalItem) => {
    setReviewTarget(record);
    reviewForm.resetFields();
    reviewForm.setFieldsValue({ conclusion: 'approve' });
  };

  const submitReview = async () => {
    if (!reviewTarget) return;
    const values = await reviewForm.validateFields();
    if (
      values.conclusion === 'approve'
      && reviewTarget.riskLevel === 1
      && !String(values.itopChangeId || '').trim()
    ) {
      message.warning('一级风险算法复核通过必须填写 iTop 变更单号');
      return;
    }
    setSubmitting(true);
    try {
      const result = await reviewAlgoApproval(
        reviewTarget.id,
        {
          conclusion: values.conclusion,
          comment: values.comment || undefined,
          itopChangeId: values.itopChangeId || undefined,
        },
        `review-${reviewTarget.id}-${currentUser?.username || 'self'}-${Date.now()}`,
      );
      message.success(
        result.conclusion === 'approved'
          ? '双人复核完成，审批已通过'
          : result.conclusion === 'rejected'
            ? '审批已拒绝，算法回流开发中'
            : `复核已记录，还需 ${result.progress.remaining} 名复核人`,
      );
      setReviewTarget(undefined);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '复核失败');
    } finally {
      setSubmitting(false);
    }
  };

  const columns = [
    { title: '审批单号', dataIndex: 'approvalNo', width: 170 },
    { title: '算法', dataIndex: 'algoCode', width: 140 },
    { title: '版本', dataIndex: 'modelVersion', width: 90 },
    {
      title: '风险',
      dataIndex: 'riskLevel',
      width: 110,
      render: (value: number) => (
        <Tag color={RISK_COLORS[value] || 'default'}>{RISK_LABELS[value] || value}</Tag>
      ),
    },
    {
      title: '门禁',
      key: 'gate',
      width: 170,
      render: (_: unknown, record: AlgoApprovalItem) => (
        <Space direction="vertical" size={0}>
          <Typography.Text>{record.gateRunNo}</Typography.Text>
          <Typography.Text type="secondary">执行于 {record.executedAt}</Typography.Text>
        </Space>
      ),
    },
    {
      title: '双人复核进度',
      key: 'progress',
      width: 240,
      render: (_: unknown, record: AlgoApprovalItem) => (
        <Space direction="vertical" size={2}>
          <Typography.Text>
            已通过 {record.progress.approved} / {record.progress.required} 人
          </Typography.Text>
          <Space size={4} wrap>
            {record.reviewers.length === 0 && <Tag>暂无复核记录</Tag>}
            {record.reviewers.map((reviewer) => (
              <Tag
                key={`${reviewer.user}-${reviewer.at}`}
                color={reviewer.conclusion === 'approve' ? 'green' : 'red'}
              >
                {reviewer.user} · {reviewer.conclusion === 'approve' ? '通过' : '拒绝'}
              </Tag>
            ))}
          </Space>
        </Space>
      ),
    },
    {
      title: '结论',
      dataIndex: 'conclusion',
      width: 110,
      render: (_: unknown, record: AlgoApprovalItem) => conclusionTag(record),
    },
    { title: '提交人', dataIndex: 'createBy', width: 100 },
    { title: '提交时间', dataIndex: 'createTime', width: 170 },
    {
      title: '操作',
      key: 'action',
      width: 110,
      render: (_: unknown, record: AlgoApprovalItem) => {
        const isSelf = currentUser?.username === record.createBy;
        const disabled =
          !access.canAlgoWrite || record.conclusion !== 'pending' || record.expired || isSelf;
        return (
          <Button
            type="link"
            size="small"
            disabled={disabled}
            title={isSelf ? '需另一名复核人，不允许自审自批' : undefined}
            onClick={() => openReview(record)}
          >
            复核
          </Button>
        );
      },
    },
  ];

  return (
    <PageContainer title="准入审批" subTitle="双人复核通过后算法进入已审批状态">
      <Card>
        <Tabs
          activeKey={tab}
          onChange={(key) => setTab(key as 'pending' | 'all')}
          items={[
            { key: 'pending', label: '待办审批' },
            { key: 'all', label: '全部审批' },
          ]}
          tabBarExtraContent={
            <Button icon={<RefreshCw size={16} />} onClick={load} loading={loading}>
              刷新
            </Button>
          }
        />
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="审批规则：两名不同账号复核通过后生效；提交人不可自审自批；一级风险必须关联 iTop 变更单号"
        />
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={list}
          columns={columns}
          pagination={{ pageSize: 20, showSizeChanger: false }}
          scroll={{ x: 1400 }}
        />
      </Card>

      <Modal
        title={`复核审批 ${reviewTarget?.approvalNo ?? ''}`}
        open={Boolean(reviewTarget)}
        onOk={submitReview}
        onCancel={() => setReviewTarget(undefined)}
        confirmLoading={submitting}
        okText="提交复核"
        cancelText="取消"
        destroyOnClose
      >
        {reviewTarget && (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message={`${reviewTarget.algoCode} · v${reviewTarget.modelVersion} · ${RISK_LABELS[reviewTarget.riskLevel]}`}
              description={`门禁 ${reviewTarget.gateRunNo} 已通过，审批有效期至 ${reviewTarget.expireAt || '—'}；还需 ${
                reviewTarget.progress.remaining
              } 名复核人`}
            />
            <Form form={reviewForm} layout="vertical">
              <Form.Item name="conclusion" label="复核结论" rules={[{ required: true }]}>
                <Radio.Group>
                  <Radio.Button value="approve">通过</Radio.Button>
                  <Radio.Button value="reject">拒绝</Radio.Button>
                </Radio.Group>
              </Form.Item>
              <Form.Item name="comment" label="复核意见" rules={[{ max: 512, message: '不超过 512 字' }]}>
                <Input.TextArea rows={3} maxLength={512} placeholder="说明复核依据与结论；拒绝时必须填写" />
              </Form.Item>
              <Form.Item
                name="itopChangeId"
                label="iTop 变更单号（一级风险通过必填）"
              >
                <Input placeholder="如 C123456" />
              </Form.Item>
            </Form>
            <Typography.Text type="secondary">
              <ShieldCheck size={14} /> 同一账号重复复核或自审自批会被接口拒绝（409）
            </Typography.Text>
          </Space>
        )}
      </Modal>
    </PageContainer>
  );
};

export default AlgorithmApprovalPage;
