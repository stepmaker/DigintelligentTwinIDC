import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { useCallback, useState } from 'react';
import {
  getPowerBatteries,
  savePowerBattery,
  updatePowerBattery,
} from '@/services/power';
import type { PowerBattery } from '@/services/power';
import BatteryDetailDrawer from '../components/BatteryDetailDrawer';
import { formatNumber, usePowerPolling } from './../components/PowerPolling';

const STATUS_META: Record<string, { color: string; text: string }> = {
  normal: { color: 'success', text: '健康' },
  warning: { color: 'warning', text: '预警' },
  critical: { color: 'error', text: '严重' },
  insufficient: { color: 'default', text: '样本不足' },
};

export default function PowerBatteryPage() {
  const access = useAccess();
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [editing, setEditing] = useState<PowerBattery | null>(null);
  const [active, setActive] = useState<PowerBattery>();
  const [form] = Form.useForm();

  const loader = useCallback(
    () =>
      getPowerBatteries({
        page,
        pageSize: 20,
        keyword: keyword || undefined,
        status,
      }),
    [page, keyword, status],
  );

  const { data, loading, error, refresh } = usePowerPolling(loader, {
    deps: [page, keyword, status],
  });

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ designLifeYears: 5 });
    setModalOpen(true);
  };

  const openEdit = (record: PowerBattery) => {
    setEditing(record);
    form.setFieldsValue({
      assetId: record.assetId,
      batteryCode: record.batteryCode,
      batteryName: record.batteryName,
      installTime: record.installTime,
      designLifeYears: record.designLifeYears ?? undefined,
      cycleCount: record.cycleCount ?? undefined,
      capacityRate: record.capacityRate ?? undefined,
      internalResistance: record.internalResistance ?? undefined,
    });
    setModalOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      if (editing) {
        await updatePowerBattery(editing.id, values);
        message.success('电池台账已更新');
      } else {
        await savePowerBattery(values);
        message.success('电池台账已登记');
      }
      setModalOpen(false);
      refresh();
    } finally {
      setSubmitting(false);
    }
  };

  const columns = [
    {
      title: '电池组',
      key: 'battery',
      render: (_: unknown, row: PowerBattery) => (
        <div>
          <Typography.Text strong>{row.batteryName || row.batteryCode}</Typography.Text>
          <div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {row.batteryCode} · {row.assetName || row.assetId}
            </Typography.Text>
          </div>
        </div>
      ),
    },
    {
      title: '健康度',
      dataIndex: 'healthScore',
      key: 'healthScore',
      width: 110,
      sorter: (a: PowerBattery, b: PowerBattery) =>
        (a.healthScore || 0) - (b.healthScore || 0),
      render: (value: number | null) =>
        value === null ? '--' : (
          <Tag color={value >= 80 ? 'success' : value >= 60 ? 'warning' : 'error'}>
            {formatNumber(value, 0)}%
          </Tag>
        ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 110,
      render: (value: string) => {
        const meta = STATUS_META[value] || { color: 'default', text: value };
        return <Tag color={meta.color}>{meta.text}</Tag>;
      },
    },
    {
      title: '剩余天数',
      dataIndex: 'remainingDays',
      key: 'remainingDays',
      width: 110,
      render: (value: number | null) =>
        value === null ? '--' : (
          <span style={{ color: value < 90 ? '#cf1322' : undefined }}>{value} 天</span>
        ),
    },
    {
      title: '服役 / 设计',
      key: 'life',
      width: 150,
      render: (_: unknown, row: PowerBattery) => (
        <Typography.Text style={{ fontSize: 12 }}>
          {row.installTime || '--'} / {row.designLifeYears ?? '--'} 年
        </Typography.Text>
      ),
    },
    {
      title: '循环 / 容量 / 内阻',
      key: 'sample',
      width: 180,
      render: (_: unknown, row: PowerBattery) => (
        <Typography.Text style={{ fontSize: 12 }}>
          {row.cycleCount ?? '--'} 次 / {row.capacityRate ?? '--'}% /{' '}
          {row.internalResistance ?? '--'} mΩ
        </Typography.Text>
      ),
    },
    {
      title: '算法版本',
      dataIndex: 'sohVersion',
      key: 'sohVersion',
      width: 120,
      render: (value: string | null) => (value ? <Tag>{value}</Tag> : '--'),
    },
    {
      title: '操作',
      key: 'action',
      width: 110,
      render: (_: unknown, row: PowerBattery) => (
        <Space size={8}>
          <Typography.Link onClick={() => setActive(row)}>详情</Typography.Link>
          {access.canPowerWrite ? (
            <Typography.Link onClick={() => openEdit(row)}>编辑</Typography.Link>
          ) : null}
        </Space>
      ),
    },
  ];

  return (
    <PageContainer
      title="蓄电池组"
      subTitle="电源管理 · 电池台账、健康度评估与剩余寿命预测"
    >
      {error ? (
        <Alert
          type="error"
          showIcon
          message="电池数据加载失败"
          description={error}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic title="电池组总数" value={data?.total ?? 0} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="健康"
              value={data?.summary.normal ?? 0}
              valueStyle={{ color: '#3f8600' }}
            />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="预警"
              value={data?.summary.warning ?? 0}
              valueStyle={{ color: '#d48806' }}
            />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card size="small">
            <Statistic
              title="严重"
              value={data?.summary.critical ?? 0}
              valueStyle={{ color: '#cf1322' }}
            />
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="电池台账"
        extra={
          <Space>
            <Typography.Link onClick={refresh}>刷新</Typography.Link>
            {access.canPowerWrite ? (
              <Button type="primary" onClick={openCreate}>
                登记电池
              </Button>
            ) : null}
          </Space>
        }
      >
        <Space wrap style={{ marginBottom: 12 }}>
          <Input.Search
            allowClear
            placeholder="电池编码 / 名称 / 资产"
            style={{ width: 240 }}
            onSearch={(value) => {
              setPage(1);
              setKeyword(value);
            }}
          />
          <Select
            allowClear
            placeholder="健康状态"
            style={{ width: 140 }}
            value={status}
            onChange={(value) => {
              setPage(1);
              setStatus(value);
            }}
            options={[
              { value: 'normal', label: '健康' },
              { value: 'warning', label: '预警' },
              { value: 'critical', label: '严重' },
              { value: 'insufficient', label: '样本不足' },
            ]}
          />
        </Space>
        <Table
          size="small"
          loading={loading}
          rowKey="id"
          columns={columns}
          dataSource={data?.list || []}
          expandable={{
            expandedRowRender: (row: PowerBattery) =>
              row.sohDetail ? (
                <Descriptions size="small" column={3} title="健康度扣分明细（可解释）">
                  <Descriptions.Item label="容量得分 60%">
                    {formatNumber(row.sohDetail.capacityScore, 1)}
                  </Descriptions.Item>
                  <Descriptions.Item label="循环得分 20%">
                    {formatNumber(row.sohDetail.cycleScore, 1)}
                  </Descriptions.Item>
                  <Descriptions.Item label="役龄得分 20%">
                    {formatNumber(row.sohDetail.ageScore, 1)}
                  </Descriptions.Item>
                  <Descriptions.Item label="内阻惩罚">
                    -{formatNumber(row.sohDetail.resistancePenalty, 1)}
                  </Descriptions.Item>
                  <Descriptions.Item label="已服役 / 设计天数">
                    {row.sohDetail.ageDays ?? '--'} / {row.sohDetail.designDays ?? '--'}
                  </Descriptions.Item>
                </Descriptions>
              ) : (
                <Typography.Text type="secondary">暂无扣分明细</Typography.Text>
              ),
          }}
          pagination={{
            current: page,
            pageSize: 20,
            total: data?.total || 0,
            showTotal: (count) => `共 ${count} 组电池`,
            onChange: setPage,
          }}
        />
      </Card>

      <Modal
        title={editing ? '编辑电池台账' : '登记电池台账'}
        open={modalOpen}
        confirmLoading={submitting}
        onOk={submit}
        onCancel={() => setModalOpen(false)}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="assetId"
            label="所属资产 ID"
            rules={[{ required: true, message: '请输入资产 ID' }]}
          >
            <Input placeholder="如 UPS-01" disabled={Boolean(editing)} />
          </Form.Item>
          <Form.Item
            name="batteryCode"
            label="电池组编码"
            rules={[{ required: true, message: '请输入电池组编码' }]}
          >
            <Input placeholder="如 BAT-A" disabled={Boolean(editing)} />
          </Form.Item>
          <Form.Item name="batteryName" label="电池组名称">
            <Input placeholder="选填" />
          </Form.Item>
          <Form.Item name="installTime" label="投运日期">
            <Input placeholder="YYYY-MM-DD" />
          </Form.Item>
          <Form.Item name="designLifeYears" label="设计寿命（年）">
            <InputNumber min={1} max={20} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="cycleCount" label="循环次数">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="capacityRate" label="容量保持率（%）">
            <InputNumber min={0} max={100} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="internalResistance" label="内阻（mΩ）">
            <InputNumber min={0} style={{ width: '100%' }} placeholder="选填" />
          </Form.Item>
          <Typography.Text type="secondary">
            未提供投运日期/循环次数/容量/内阻时，预测返回“样本不足”，不填默认值。
          </Typography.Text>
        </Form>
      </Modal>

      <BatteryDetailDrawer
        open={Boolean(active)}
        battery={active}
        onClose={() => setActive(undefined)}
      />
    </PageContainer>
  );
}
