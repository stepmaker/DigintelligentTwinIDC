import { PageContainer } from '@ant-design/pro-components';
import { useModel, useNavigate } from '@umijs/max';
import {
  Badge,
  Button,
  Card,
  Empty,
  Input,
  message,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { TicketStatus, TicketType, WorkOrder } from '@/services/workorder';
import {
  listTickets,
  parseStatus,
  priorityColor,
  TICKET_TYPE_DISPLAY,
  toTicketPathKey,
} from '@/services/workorder';
import SlaTimeline from './components/SlaTimeline';

interface KanbanColumn {
  key: string;
  title: string;
  color: string;
  statuses: TicketStatus[];
}

const COLUMNS: KanbanColumn[] = [
  { key: 'new', title: '待处理', color: '#8c8c8c', statuses: ['new'] },
  {
    key: 'assigned',
    title: '已分派',
    color: '#1677ff',
    statuses: ['assigned', 'planned'],
  },
  {
    key: 'approval',
    title: '待审批',
    color: '#faad14',
    statuses: ['waiting_for_approval', 'approved'],
  },
  {
    key: 'processing',
    title: '处理中',
    color: '#13c2c2',
    statuses: ['in_progress', 'pending', 'escalated_tto', 'escalated_ttr'],
  },
  {
    key: 'acceptance',
    title: '待验收',
    color: '#722ed1',
    statuses: ['resolved', 'verification', 'delivered'],
  },
  {
    key: 'closed',
    title: '已闭环',
    color: '#52c41a',
    statuses: ['closed', 'rejected'],
  },
];

const TYPE_OPTIONS: { value: TicketType; label: string }[] = [
  { value: 'incident', label: '故障' },
  { value: 'change', label: '变更' },
  { value: 'service_request', label: '请求' },
];

const Kanban: React.FC = () => {
  const navigate = useNavigate();
  const { initialState } = useModel('@@initialState');
  const currentUser = initialState?.currentUser;
  const roomIds =
    currentUser?.dataScope?.type === 'rooms'
      ? currentUser.dataScope.roomIds
      : undefined;

  const [tickets, setTickets] = useState<WorkOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [types, setTypes] = useState<TicketType[]>([]);
  const [keyword, setKeyword] = useState('');

  const fetchTickets = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listTickets({
        page: 1,
        pageSize: 500,
        roomIds,
      });
      setTickets(result.data);
      if (result.error) {
        message.error(`看板加载失败：${result.error}`);
      }
    } catch {
      message.error('看板加载失败，请检查 iTop 服务');
      setTickets([]);
    } finally {
      setLoading(false);
    }
  }, [roomIds]);

  useEffect(() => {
    fetchTickets();
  }, [fetchTickets]);

  const filtered = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    return tickets.filter((ticket) => {
      if (types.length && !types.includes(ticket.type)) return false;
      if (!text) return true;
      return (
        ticket.title.toLowerCase().includes(text) ||
        (ticket.ref || '').toLowerCase().includes(text) ||
        (ticket.assignee || '').toLowerCase().includes(text)
      );
    });
  }, [tickets, types, keyword]);

  const grouped = useMemo(() => {
    const map = new Map<string, WorkOrder[]>();
    COLUMNS.forEach((column) => {
      map.set(
        column.key,
        filtered.filter((ticket) =>
          column.statuses.includes(parseStatus(ticket.itopStatus)),
        ),
      );
    });
    return map;
  }, [filtered]);

  return (
    <PageContainer
      extra={
        <Space wrap>
          <Select
            mode="multiple"
            allowClear
            placeholder="类型"
            style={{ minWidth: 150 }}
            value={types}
            options={TYPE_OPTIONS}
            onChange={setTypes}
          />
          <Input.Search
            allowClear
            placeholder="搜索工单号/标题/负责人"
            style={{ width: 240 }}
            onSearch={setKeyword}
          />
          <Button icon={<RefreshCw size={14} />} onClick={fetchTickets}>
            刷新
          </Button>
        </Space>
      }
    >
      <Spin spinning={loading}>
        <div
          style={{
            display: 'flex',
            gap: 16,
            overflowX: 'auto',
            paddingBottom: 8,
          }}
        >
          {COLUMNS.map((column) => {
            const items = grouped.get(column.key) ?? [];
            return (
              <Card
                key={column.key}
                size="small"
                style={{ minWidth: 280, width: 300, flex: '0 0 auto' }}
                title={
                  <Space>
                    <Badge color={column.color} />
                    <span>{column.title}</span>
                    <Tag>{items.length}</Tag>
                  </Space>
                }
              >
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {items.length === 0 && (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="暂无工单"
                    />
                  )}
                  {items.map((ticket) => (
                    <Card
                      key={ticket.itopKey}
                      size="small"
                      hoverable
                      onClick={() =>
                        navigate(
                          `/workorder/detail/${toTicketPathKey(ticket.itopKey)}`,
                        )
                      }
                    >
                      <Space
                        direction="vertical"
                        size={4}
                        style={{ width: '100%' }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {ticket.ref || ticket.itopKey}
                          </Typography.Text>
                          <Tag color={TICKET_TYPE_DISPLAY[ticket.type]?.color}>
                            {TICKET_TYPE_DISPLAY[ticket.type]?.label}
                          </Tag>
                        </div>
                        <Typography.Text
                          strong
                          ellipsis={{ tooltip: ticket.title }}
                        >
                          {ticket.title}
                        </Typography.Text>
                        <Space size={8} wrap>
                          <Space size={4}>
                            <Badge
                              color={priorityColor(ticket.priority.priority)}
                            />
                            <span style={{ fontSize: 12 }}>
                              P{ticket.priority.priority}
                            </span>
                          </Space>
                          <SlaTimeline slaInfo={ticket.slaInfo} compact />
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {ticket.assignee || '未分派'}
                          </Typography.Text>
                        </Space>
                      </Space>
                    </Card>
                  ))}
                </Space>
              </Card>
            );
          })}
        </div>
      </Spin>
    </PageContainer>
  );
};

export default Kanban;
