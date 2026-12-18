import { PageContainer } from '@ant-design/pro-components';
import { history, useParams } from '@umijs/max';
import {
  Badge,
  Button,
  Card,
  Descriptions,
  Empty,
  Form,
  Input,
  List,
  message,
  Modal,
  Result,
  Space,
  Spin,
  Tabs,
  Tag,
  Timeline,
  Typography,
} from 'antd';
import { ArrowLeft, Crosshair, Edit3 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getCabinet } from '@/services/idc/cabinet';
import { getDevice } from '@/services/idc/device';
import {
  fromTicketPathKey,
  getTicket,
  getTicketHistory,
  priorityColor,
  TICKET_TYPE_DISPLAY,
  transitionTicket,
  updateTicket,
} from '@/services/workorder';
import type {
  CIBinding,
  TicketHistoryEntry,
  TicketTransitionInput,
  WorkOrder,
} from '@/services/workorder';
import SlaTimeline from './components/SlaTimeline';
import TicketStatusTag from './components/TicketStatusTag';
import TransitionButtons from './components/TransitionButtons';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin/constants';

const { TextArea } = Input;

const TYPE_LABEL: Record<CIBinding['type'], string> = {
  datacenter: '机房',
  cabinet: '机柜',
  device: '设备',
};

const WorkOrderDetail: React.FC = () => {
  const { itopKey: pathKey = '' } = useParams<{ itopKey: string }>();
  const itopKey = fromTicketPathKey(pathKey);
  const { hasPerm } = usePermission();
  const canTransition = hasPerm(PERMISSIONS.WORKORDER_TRANSITION);

  const [workOrder, setWorkOrder] = useState<WorkOrder | null>(null);
  const [timelineData, setTimelineData] = useState<TicketHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [transiting, setTransiting] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    if (!itopKey) return;
    setLoading(true);
    try {
      const [detail, timeline] = await Promise.all([
        getTicket(itopKey),
        getTicketHistory(itopKey),
      ]);
      setWorkOrder(detail);
      setTimelineData(timeline);
    } catch (error) {
      console.error('[WorkOrderDetail] load failed:', error);
      setWorkOrder(null);
    } finally {
      setLoading(false);
    }
  }, [itopKey]);

  useEffect(() => {
    load();
  }, [load]);

  const handleTransition = async (
    stimulus: string,
    fields?: TicketTransitionInput,
  ) => {
    setTransiting(true);
    try {
      const ok = await transitionTicket(
        itopKey,
        stimulus,
        comment || undefined,
        fields,
      );
      if (ok) {
        message.success('状态流转成功');
        setComment('');
        await load();
      } else {
        message.error('状态流转失败，请查看控制台日志');
      }
    } finally {
      setTransiting(false);
    }
  };

  const handleUpdateAssignee = async () => {
    const values = await form.validateFields();
    const ok = await updateTicket(itopKey, { assignee: values.assignee });
    if (ok) {
      message.success('负责人已更新');
      setAssignModalOpen(false);
      await load();
    } else {
      message.error('负责人更新失败');
    }
  };

  const handleLocateIn3D = async (ci: CIBinding) => {
    let dcId = '';
    try {
      if (ci.type === 'datacenter') {
        dcId = ci.id;
      } else if (ci.type === 'cabinet') {
        const res = await getCabinet(ci.id);
        dcId = res?.data?.datacenterId || '';
      } else {
        const deviceRes = await getDevice(ci.id);
        const cabinetId = deviceRes?.data?.cabinetId;
        if (cabinetId) {
          const cabRes = await getCabinet(cabinetId);
          dcId = cabRes?.data?.datacenterId || '';
        }
      }
    } catch (error) {
      console.warn('[WorkOrderDetail] resolve CI datacenter failed:', error);
    }

    history.push(dcId ? `/datacenter3d?id=${dcId}` : '/datacenter3d', {
      locateCI: ci,
      highlight: true,
    });
  };

  if (loading) {
    return (
      <PageContainer>
        <div style={{ textAlign: 'center', padding: '80px 0' }}>
          <Spin size="large" tip="加载工单中..." />
        </div>
      </PageContainer>
    );
  }

  if (!workOrder) {
    return (
      <PageContainer>
        <Result
          status="404"
          title="工单不存在"
          subTitle={`未找到工单 ${itopKey}，可能已被删除或 iTop 服务不可达`}
          extra={
            <Button type="primary" onClick={() => history.push('/workorder/list')}>
              返回列表
            </Button>
          }
        />
      </PageContainer>
    );
  }

  const basicTab = (
    <>
      <Descriptions bordered column={2} size="small">
        <Descriptions.Item label="工单号">
          {workOrder.ref || workOrder.itopKey}
        </Descriptions.Item>
        <Descriptions.Item label="类型">
          <Tag color={TICKET_TYPE_DISPLAY[workOrder.type]?.color}>
            {TICKET_TYPE_DISPLAY[workOrder.type]?.label}
          </Tag>
        </Descriptions.Item>
        <Descriptions.Item label="申请人">{workOrder.requester}</Descriptions.Item>
        <Descriptions.Item label="负责人">
          {workOrder.assignee || '未分派'}
        </Descriptions.Item>
        <Descriptions.Item label="创建时间" span={2}>
          {workOrder.createTime}
        </Descriptions.Item>
        <Descriptions.Item label="描述" span={2}>
          {workOrder.description || '—'}
        </Descriptions.Item>
        {workOrder.relatedAlarmId && (
          <Descriptions.Item label="关联告警" span={2}>
            {workOrder.relatedAlarmId}
          </Descriptions.Item>
        )}
        {workOrder.changeRisk && (
          <Descriptions.Item label="变更风险">
            <Tag color="orange">{workOrder.changeRisk}</Tag>
          </Descriptions.Item>
        )}
        {workOrder.changeRisk && (
          <Descriptions.Item label="回滚方案">
            {workOrder.rollbackPlan || '—'}
          </Descriptions.Item>
        )}
      </Descriptions>

      <Card title="关联 CI" size="small" style={{ marginTop: 16 }}>
        {workOrder.ciBindings.length === 0 ? (
          <Empty description="未关联 CI" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <List
            size="small"
            dataSource={workOrder.ciBindings}
            renderItem={(ci) => (
              <List.Item
                actions={[
                  <Button
                    key="locate"
                    type="link"
                    size="small"
                    icon={<Crosshair size={14} />}
                    onClick={() => handleLocateIn3D(ci)}
                  >
                    3D 定位
                  </Button>,
                ]}
              >
                <Space>
                  <Tag>{TYPE_LABEL[ci.type]}</Tag>
                  {ci.name}
                  <Typography.Text type="secondary">({ci.id})</Typography.Text>
                </Space>
              </List.Item>
            )}
          />
        )}
      </Card>
    </>
  );

  const historyTab =
    timelineData.length === 0 ? (
      <Empty description="暂无流转记录" image={Empty.PRESENTED_IMAGE_SIMPLE} />
    ) : (
      <Timeline
        items={timelineData.map((entry) => ({
          color: 'blue',
          children: (
            <div>
              <div style={{ fontWeight: 500 }}>{entry.action}</div>
              <div style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12 }}>
                {entry.date} · {entry.author}
              </div>
              {entry.comment && <div>{entry.comment}</div>}
            </div>
          ),
        }))}
      />
    );

  return (
    <PageContainer
      header={{
        title: workOrder.title,
        extra: [
          <Button
            key="back"
            icon={<ArrowLeft size={14} />}
            onClick={() => history.push('/workorder/list')}
          >
            返回列表
          </Button>,
        ],
      }}
    >
      <Card style={{ marginBottom: 16 }}>
        <Space size={24} wrap>
          <span>
            <Typography.Text type="secondary">工单号：</Typography.Text>
            {workOrder.ref || workOrder.itopKey}
          </span>
          <span>
            <Typography.Text type="secondary">状态：</Typography.Text>
            <TicketStatusTag itopStatus={workOrder.itopStatus} />
          </span>
          <span>
            <Typography.Text type="secondary">优先级：</Typography.Text>
            <Badge color={priorityColor(workOrder.priority.priority)} />
            P{workOrder.priority.priority}
          </span>
          <span style={{ minWidth: 220 }}>
            <Typography.Text type="secondary">SLA：</Typography.Text>
            <SlaTimeline slaInfo={workOrder.slaInfo} />
          </span>
        </Space>
        <div style={{ marginTop: 16 }}>
          {canTransition && (
            <TransitionButtons
              workOrder={workOrder}
              loading={transiting}
              onTransition={handleTransition}
            />
          )}
        </div>
      </Card>

      <Card>
        <Tabs
          items={[
            { key: 'basic', label: '基本信息', children: basicTab },
            { key: 'history', label: '流转日志', children: historyTab },
            {
              key: 'attachments',
              label: '附件',
              children: (
                <Empty
                  description="附件功能将在 Phase 2 提供"
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                />
              ),
            },
            {
              key: 'handle',
              label: '处理',
              children: (
                <Space direction="vertical" style={{ width: '100%' }}>
                  <TextArea
                    rows={3}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="填写处理备注（可选），随状态流转写入 iTop"
                  />
                  <Space>
                    {canTransition && (
                      <>
                        <TransitionButtons
                          workOrder={workOrder}
                          loading={transiting}
                          onTransition={handleTransition}
                        />
                        <Button
                          icon={<Edit3 size={14} />}
                          onClick={() => {
                            form.setFieldsValue({
                              assignee: workOrder.assignee,
                            });
                            setAssignModalOpen(true);
                          }}
                        >
                          修改负责人
                        </Button>
                      </>
                    )}
                  </Space>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="修改负责人"
        open={assignModalOpen}
        onCancel={() => setAssignModalOpen(false)}
        onOk={handleUpdateAssignee}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="assignee"
            label="负责人"
            rules={[{ required: true, message: '请输入负责人' }]}
          >
            <Input placeholder="iTop 登录名或姓名" />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default WorkOrderDetail;
