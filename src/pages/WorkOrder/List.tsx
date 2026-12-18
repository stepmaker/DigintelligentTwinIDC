import { PageContainer } from '@ant-design/pro-components';
import { history, useModel } from '@umijs/max';
import {
  Badge,
  Button,
  Card,
  Col,
  Input,
  message,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import { AlertTriangle, Clock, Plus, RefreshCw, User } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getCurrentAgent,
  listTickets,
  parseStatus,
  priorityColor,
  TICKET_TYPE_DISPLAY,
  toTicketPathKey,
  transitionTicket,
} from '@/services/workorder';
import type {
  TicketFilter,
  TicketStatus,
  TicketTransitionInput,
  TicketType,
  WorkOrder,
} from '@/services/workorder';
import SlaTimeline from './components/SlaTimeline';
import TicketStatusTag from './components/TicketStatusTag';
import TransitionButtons from './components/TransitionButtons';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin/constants';

const TYPE_OPTIONS: { value: TicketType; label: string }[] = [
  { value: 'incident', label: '故障' },
  { value: 'change', label: '变更' },
  { value: 'service_request', label: '请求' },
];

const STATUS_OPTIONS: { value: TicketStatus; label: string }[] = [
  { value: 'new', label: '待处理' },
  { value: 'assigned', label: '已分派' },
  { value: 'pending', label: '挂起中' },
  { value: 'waiting_for_approval', label: '待审批' },
  { value: 'approved', label: '已审批' },
  { value: 'planned', label: '已规划' },
  { value: 'resolved', label: '待验收' },
  { value: 'closed', label: '已闭环' },
  { value: 'rejected', label: '已驳回' },
  { value: 'escalated_tto', label: '响应超时' },
  { value: 'escalated_ttr', label: '解决超时' },
];

const isClosed = (wo: WorkOrder) =>
  ['closed', 'rejected'].includes(parseStatus(wo.itopStatus));

const WorkOrderList: React.FC = () => {
  const { initialState } = useModel('@@initialState');
  const currentUser = initialState?.currentUser;
  const { hasPerm } = usePermission();
  const canCreate = hasPerm(PERMISSIONS.WORKORDER_CREATE);
  const canTransition = hasPerm(PERMISSIONS.WORKORDER_TRANSITION);
  // 数据权限：engineer / operator 按授权机房过滤
  const roomIds =
    currentUser?.dataScope?.type === 'rooms'
      ? currentUser.dataScope.roomIds
      : undefined;

  const [data, setData] = useState<WorkOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [transitingKey, setTransitingKey] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [types, setTypes] = useState<TicketType[]>([]);
  const [statuses, setStatuses] = useState<TicketStatus[]>([]);
  const [assignee, setAssignee] = useState('');
  const [keyword, setKeyword] = useState('');

  const [stats, setStats] = useState({
    myTodo: 0,
    urgent: 0,
    todayNew: 0,
    slaWarning: 0,
  });

  const buildFilter = useCallback(
    (targetPage: number, targetPageSize: number): TicketFilter => ({
      type: types.length ? types : undefined,
      status: statuses.length ? statuses : undefined,
      assignee: assignee.trim() || undefined,
      keyword: keyword.trim() || undefined,
      roomIds,
      page: targetPage,
      pageSize: targetPageSize,
    }),
    [types, statuses, assignee, keyword, roomIds],
  );

  const fetchList = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listTickets(buildFilter(page, pageSize));
      setData(result.data);
      setTotal(result.total);
      if (result.error) {
        message.error(`工单列表加载失败，请检查 iTop 服务：${result.error}`);
      }
    } catch (error) {
      console.error('[WorkOrderList] fetch failed:', error);
      message.error('工单列表加载失败，请检查 iTop 服务');
      setData([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [buildFilter, page, pageSize]);

  // 统计卡片：单独拉取最近 500 条做近似统计
  const fetchStats = useCallback(async () => {
    const [result, agent] = await Promise.all([
      listTickets({ page: 1, pageSize: 500, roomIds }),
      getCurrentAgent().catch(() => null),
    ]);
    const today = new Date().toDateString();
    // 优先按 Person ID 比对；名称仅作兜底（iTop 的 agent_name 与 Person friendlyname 可能不同）
    const myNames = [agent?.name, agent?.login, currentUser?.name].filter(
      (name): name is string => !!name,
    );
    const isMine = (wo: WorkOrder) =>
      !isClosed(wo) &&
      (agent?.id
        ? wo.assigneeId === agent.id
        : !!wo.assignee && myNames.includes(wo.assignee));

    setStats({
      myTodo: result.data.filter(isMine).length,
      urgent: result.data.filter(
        (wo) => !isClosed(wo) && wo.priority.priority <= 2,
      ).length,
      todayNew: result.data.filter(
        (wo) => new Date(wo.createTime).toDateString() === today,
      ).length,
      slaWarning: result.data.filter(
        (wo) => !isClosed(wo) && wo.slaInfo?.status === 'warning',
      ).length,
    });
  }, [currentUser?.name, roomIds]);

  useEffect(() => {
    fetchList();
  }, [fetchList]);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  const handleTransition = async (
    wo: WorkOrder,
    stimulus: string,
    fields?: TicketTransitionInput,
  ) => {
    setTransitingKey(wo.itopKey);
    try {
      const ok = await transitionTicket(wo.itopKey, stimulus, undefined, fields);
      if (ok) {
        message.success('状态流转成功');
        await Promise.all([fetchList(), fetchStats()]);
      } else {
        message.error('状态流转失败，请查看控制台日志');
      }
    } finally {
      setTransitingKey(null);
    }
  };

  const columns = useMemo(
    () => [
      {
        title: '工单号',
        dataIndex: 'ref',
        key: 'ref',
        width: 110,
        render: (_: unknown, record: WorkOrder) => (
          <Typography.Link
            onClick={() =>
              history.push(`/workorder/detail/${toTicketPathKey(record.itopKey)}`)
            }
          >
            {record.ref || record.itopKey}
          </Typography.Link>
        ),
      },
      {
        title: '类型',
        dataIndex: 'type',
        key: 'type',
        width: 80,
        render: (type: TicketType) => (
          <Tag color={TICKET_TYPE_DISPLAY[type]?.color}>
            {TICKET_TYPE_DISPLAY[type]?.label || type}
          </Tag>
        ),
      },
      {
        title: '标题',
        dataIndex: 'title',
        key: 'title',
        ellipsis: true,
        render: (title: string, record: WorkOrder) => (
          <Typography.Link
            onClick={() =>
              history.push(`/workorder/detail/${toTicketPathKey(record.itopKey)}`)
            }
          >
            {title}
          </Typography.Link>
        ),
      },
      {
        title: '关联 CI',
        dataIndex: 'ciBindings',
        key: 'ciBindings',
        width: 180,
        ellipsis: true,
        render: (_: unknown, record: WorkOrder) =>
          record.ciBindings.length
            ? record.ciBindings.map((ci) => ci.name).join('、')
            : '—',
      },
      {
        title: '状态',
        dataIndex: 'itopStatus',
        key: 'itopStatus',
        width: 100,
        render: (status: string) => <TicketStatusTag itopStatus={status} />,
      },
      {
        title: '优先级',
        dataIndex: 'priority',
        key: 'priority',
        width: 90,
        render: (_: unknown, record: WorkOrder) => (
          <Space size={4}>
            <Badge color={priorityColor(record.priority.priority)} />
            P{record.priority.priority}
          </Space>
        ),
      },
      {
        title: '负责人',
        dataIndex: 'assignee',
        key: 'assignee',
        width: 100,
        render: (value?: string) => value || '—',
      },
      {
        title: 'SLA',
        dataIndex: 'slaInfo',
        key: 'slaInfo',
        width: 110,
        render: (_: unknown, record: WorkOrder) => (
          <SlaTimeline slaInfo={record.slaInfo} compact />
        ),
      },
      {
        title: '创建时间',
        dataIndex: 'createTime',
        key: 'createTime',
        width: 160,
        render: (value: string) => value?.replace('T', ' ')?.slice(0, 19) || '—',
      },
      {
        title: '操作',
        key: 'action',
        width: 220,
        render: (_: unknown, record: WorkOrder) => (
          <Space size={4} wrap>
            <Button
              type="link"
              size="small"
              onClick={() =>
                history.push(
                  `/workorder/detail/${toTicketPathKey(record.itopKey)}`,
                )
              }
            >
              详情
            </Button>
            {canTransition && (
              <TransitionButtons
                workOrder={record}
                loading={transitingKey === record.itopKey}
                onTransition={(stimulus, fields) =>
                  handleTransition(record, stimulus, fields)
                }
              />
            )}
          </Space>
        ),
      },
    ],
    // handleTransition 依赖 fetchList/fetchStats，这里通过闭包引用最新值
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transitingKey, fetchList, fetchStats, canTransition],
  );

  return (
    <PageContainer>
      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col xs={12} sm={6}>
          <Card>
            <Statistic
              title="我的待办"
              value={stats.myTodo}
              prefix={<User size={16} />}
            />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card>
            <Statistic
              title="紧急工单"
              value={stats.urgent}
              valueStyle={{ color: '#cf1322' }}
              prefix={<AlertTriangle size={16} />}
            />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card>
            <Statistic title="今日新建" value={stats.todayNew} />
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card>
            <Statistic
              title="SLA 即将超时"
              value={stats.slaWarning}
              valueStyle={{ color: '#faad14' }}
              prefix={<Clock size={16} />}
            />
          </Card>
        </Col>
      </Row>

      <Card
        title="工单列表"
        extra={
          <Space wrap>
            <Select
              mode="multiple"
              allowClear
              placeholder="类型"
              style={{ minWidth: 150 }}
              value={types}
              options={TYPE_OPTIONS}
              onChange={(value) => {
                setTypes(value);
                setPage(1);
              }}
            />
            <Select
              mode="multiple"
              allowClear
              placeholder="状态"
              style={{ minWidth: 180 }}
              value={statuses}
              options={STATUS_OPTIONS}
              onChange={(value) => {
                setStatuses(value);
                setPage(1);
              }}
            />
            <Input
              allowClear
              placeholder="负责人"
              style={{ width: 130 }}
              value={assignee}
              onChange={(e) => {
                setAssignee(e.target.value);
                setPage(1);
              }}
            />
            <Input.Search
              allowClear
              placeholder="搜索标题/描述"
              style={{ width: 220 }}
              onSearch={(value) => {
                setKeyword(value);
                setPage(1);
              }}
            />
            <Button
              icon={<RefreshCw size={14} />}
              onClick={() => {
                fetchList();
                fetchStats();
              }}
            >
              刷新
            </Button>
            <Button
              type="primary"
              icon={<Plus size={14} />}
              disabled={!canCreate}
              onClick={() => history.push('/workorder/create')}
            >
              新建工单
            </Button>
          </Space>
        }
      >
        <Table<WorkOrder>
          rowKey="itopKey"
          loading={loading}
          dataSource={data}
          columns={columns}
          scroll={{ x: 1300 }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showQuickJumper: true,
            showTotal: (value) => `共 ${value} 条`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
        />
      </Card>
    </PageContainer>
  );
};

export default WorkOrderList;
