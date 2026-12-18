import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  message,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
} from 'antd';
import dayjs from 'dayjs';
import { RefreshCw, PlayCircle } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import {
  fetchSyncLogs,
  fetchSyncState,
  getAuditOperator,
  PERMISSIONS,
  triggerSync,
} from '@/services/admin';
import type { SyncLog, SyncState } from '@/services/admin';

const STATUS_TAG: Record<SyncLog['status'], { color: string; text: string }> = {
  running: { color: 'processing', text: '同步中' },
  success: { color: 'success', text: '成功' },
  partial: { color: 'warning', text: '部分成功' },
  failed: { color: 'error', text: '失败' },
};

const EMPTY_STATE: SyncState = { lastSyncAt: null, syncedCount: 0, running: false };

const formatTime = (value?: string | null) =>
  value ? dayjs(value).format('YYYY-MM-DD HH:mm:ss') : '—';

const AssetSyncLog: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [state, setState] = useState<SyncState>(EMPTY_STATE);
  const [mode, setMode] = useState<SyncLog['mode']>('incremental');
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [nextLogs, nextState] = await Promise.all([
        fetchSyncLogs(),
        fetchSyncState(),
      ]);
      setLogs(nextLogs);
      setState(nextState);
    } catch (error) {
      message.error(`加载同步日志失败：${(error as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const summary = useMemo(
    () =>
      logs.reduce(
        (acc, log) => ({
          created: acc.created + log.created,
          updated: acc.updated + log.updated,
          failed: acc.failed + log.failed,
        }),
        { created: 0, updated: 0, failed: 0 },
      ),
    [logs],
  );

  const busy = running || state.running;

  const handleRun = async () => {
    setRunning(true);
    try {
      const log = await triggerSync(mode, getAuditOperator());
      message.success(
        `同步完成：新增 ${log.created} / 更新 ${log.updated} / 失败 ${log.failed}`,
      );
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setRunning(false);
      // 失败时后端也会落一条日志，统一刷新
      await reload();
    }
  };

  const columns = [
    {
      title: '开始时间',
      dataIndex: 'startedAt',
      width: 170,
      render: (value: string) => formatTime(value),
    },
    {
      title: '结束时间',
      dataIndex: 'finishedAt',
      width: 170,
      render: (value?: string) => formatTime(value),
    },
    {
      title: '模式',
      dataIndex: 'mode',
      width: 100,
      render: (value: SyncLog['mode']) => (
        <Tag color={value === 'full' ? 'purple' : 'blue'}>
          {value === 'full' ? '全量' : '增量'}
        </Tag>
      ),
    },
    { title: '新增', dataIndex: 'created', width: 80 },
    { title: '更新', dataIndex: 'updated', width: 80 },
    {
      title: '失败',
      dataIndex: 'failed',
      width: 80,
      render: (value: number) =>
        value > 0 ? <Tag color="error">{value}</Tag> : value,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      render: (value: SyncLog['status']) => (
        <Tag color={STATUS_TAG[value]?.color}>{STATUS_TAG[value]?.text}</Tag>
      ),
    },
    {
      title: '说明',
      dataIndex: 'message',
      render: (value?: string) => value || '—',
    },
  ];

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="CI 同步日志"
        description="主数据源为 3d-datacenter 资产库，单向同步至 iTop CMDB。点击“触发同步”将执行 scripts/sync-itop-ci.js，同步结果实时写入下方日志。"
      />
      <Card style={{ marginBottom: 16 }}>
        <Space size={48} wrap>
          <Statistic
            title="最近同步时间"
            value={formatTime(state.lastSyncAt)}
          />
          <Statistic title="已同步 CI" value={state.syncedCount} />
          <Statistic title="累计新增 CI" value={summary.created} />
          <Statistic title="累计更新 CI" value={summary.updated} />
          <Statistic
            title="累计失败"
            value={summary.failed}
            valueStyle={{ color: summary.failed ? '#cf1322' : undefined }}
          />
          <Space>
            <Select<SyncLog['mode']>
              value={mode}
              style={{ width: 120 }}
              options={[
                { value: 'incremental', label: '增量同步' },
                { value: 'full', label: '全量同步' },
              ]}
              onChange={setMode}
            />
            <Button
              type="primary"
              icon={<PlayCircle size={14} />}
              loading={busy}
              disabled={!canWrite || busy}
              onClick={handleRun}
            >
              触发同步
            </Button>
            <Button
              icon={<RefreshCw size={14} />}
              loading={loading}
              onClick={reload}
            >
              刷新
            </Button>
          </Space>
        </Space>
      </Card>
      <Card>
        <Table<SyncLog>
          rowKey="id"
          loading={loading}
          dataSource={logs}
          columns={columns}
          pagination={{ pageSize: 10, showSizeChanger: false }}
          scroll={{ x: 1100 }}
        />
      </Card>
    </PageContainer>
  );
};

export default AssetSyncLog;
