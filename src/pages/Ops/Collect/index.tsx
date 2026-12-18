import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
} from 'antd';
import {
  Edit2,
  FileText,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Wifi,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createCollectSource,
  createCollectTask,
  deleteCollectSource,
  deleteCollectTask,
  getCollectLogs,
  getCollectSources,
  getCollectTasks,
  runCollectTask,
  testCollectSource,
  updateCollectSource,
  updateCollectTask,
  type CollectLog,
  type CollectSource,
  type CollectTask,
} from '@/services/ops/collect';
import { OPS_STATUS_LABELS, opsLabel } from '../labels';

const domainOptions = ['device', 'donghuan', 'storage', 'network', 'security', 'compute'];
const protocolOptions = ['http', 'snmp', 'modbus', 'ssh'];

const runStatusColor: Record<string, string> = {
  running: 'processing',
  success: 'green',
  failed: 'red',
  partial: 'orange',
};

const CollectPage: React.FC = () => {
  const access = useAccess();
  const [activeTab, setActiveTab] = useState('sources');

  const [sourceLoading, setSourceLoading] = useState(true);
  const [sources, setSources] = useState<CollectSource[]>([]);
  const [sourceTotal, setSourceTotal] = useState(0);
  const [sourcePage, setSourcePage] = useState(1);
  const [sourcePageSize, setSourcePageSize] = useState(10);
  const [sourceKeyword, setSourceKeyword] = useState('');
  const [sourceDomain, setSourceDomain] = useState('');
  const [sourceProtocol, setSourceProtocol] = useState('');

  const [taskLoading, setTaskLoading] = useState(true);
  const [tasks, setTasks] = useState<CollectTask[]>([]);
  const [taskTotal, setTaskTotal] = useState(0);
  const [taskPage, setTaskPage] = useState(1);
  const [taskPageSize, setTaskPageSize] = useState(10);
  const [taskKeyword, setTaskKeyword] = useState('');
  const [taskStatus, setTaskStatus] = useState('');

  const [logLoading, setLogLoading] = useState(true);
  const [logs, setLogs] = useState<CollectLog[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [logPage, setLogPage] = useState(1);
  const [logPageSize, setLogPageSize] = useState(10);
  const [logStatus, setLogStatus] = useState('');

  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [editingSource, setEditingSource] = useState<CollectSource | null>(null);
  const [sourceSubmitting, setSourceSubmitting] = useState(false);
  const [sourceForm] = Form.useForm();

  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<CollectTask | null>(null);
  const [taskSubmitting, setTaskSubmitting] = useState(false);
  const [taskForm] = Form.useForm();

  const fetchSources = useCallback(async () => {
    setSourceLoading(true);
    try {
      const res = await getCollectSources({
        page: sourcePage,
        pageSize: sourcePageSize,
        keyword: sourceKeyword || undefined,
        domain: sourceDomain || undefined,
        protocol: sourceProtocol || undefined,
      });
      setSources(res.list);
      setSourceTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '获取采集源失败');
    } finally {
      setSourceLoading(false);
    }
  }, [sourcePage, sourcePageSize, sourceKeyword, sourceDomain, sourceProtocol]);

  const fetchTasks = useCallback(async () => {
    setTaskLoading(true);
    try {
      const res = await getCollectTasks({
        page: taskPage,
        pageSize: taskPageSize,
        keyword: taskKeyword || undefined,
        status: taskStatus || undefined,
      });
      setTasks(res.list);
      setTaskTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '获取采集任务失败');
    } finally {
      setTaskLoading(false);
    }
  }, [taskPage, taskPageSize, taskKeyword, taskStatus]);

  const fetchLogs = useCallback(async () => {
    setLogLoading(true);
    try {
      const res = await getCollectLogs({
        page: logPage,
        pageSize: logPageSize,
        status: logStatus || undefined,
      });
      setLogs(res.list);
      setLogTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '获取采集日志失败');
    } finally {
      setLogLoading(false);
    }
  }, [logPage, logPageSize, logStatus]);

  useEffect(() => {
    fetchSources();
  }, [fetchSources]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const openSourceModal = (source?: CollectSource) => {
    setEditingSource(source || null);
    sourceForm.resetFields();
    if (source) {
      sourceForm.setFieldsValue({
        sourceCode: source.sourceCode,
        sourceName: source.sourceName,
        domainCode: source.domainCode,
        protocol: source.protocol,
        assetId: source.assetId || undefined,
        host: source.host || undefined,
        port: source.port || undefined,
        credentialRef: source.credentialRef || undefined,
        configJson:
          source.configJson === null || source.configJson === undefined
            ? ''
            : JSON.stringify(source.configJson, null, 2),
        status: source.status === 1,
      });
    } else {
      sourceForm.setFieldsValue({ status: true, protocol: 'http', domainCode: 'device' });
    }
    setSourceModalOpen(true);
  };

  const submitSource = async () => {
    try {
      const values = await sourceForm.validateFields();
      let configJson: unknown;
      if (typeof values.configJson === 'string' && values.configJson.trim()) {
        try {
          configJson = JSON.parse(values.configJson);
        } catch (_error) {
          message.error('配置 JSON 格式不正确');
          return;
        }
      }
      setSourceSubmitting(true);
      const payload = {
        sourceCode: values.sourceCode,
        sourceName: values.sourceName,
        domainCode: values.domainCode,
        protocol: values.protocol,
        assetId: values.assetId,
        host: values.host,
        port: values.port,
        credentialRef: values.credentialRef,
        configJson,
        status: values.status ? 1 : 0,
      };
      if (editingSource) {
        await updateCollectSource(editingSource.id, payload);
      } else {
        await createCollectSource(payload);
      }
      message.success(editingSource ? '采集源已更新' : '采集源已创建');
      setSourceModalOpen(false);
      fetchSources();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '保存失败');
    } finally {
      setSourceSubmitting(false);
    }
  };

  const handleTestSource = async (source: CollectSource) => {
    try {
      const result = await testCollectSource(source.id);
      message.success(
        `连通性测试完成：${String((result as { message?: string }).message || '成功')}`,
      );
      fetchSources();
    } catch (error) {
      message.error((error as Error).message || '测试失败');
    }
  };

  const handleDeleteSource = async (source: CollectSource) => {
    try {
      await deleteCollectSource(source.id);
      message.success('采集源已删除');
      fetchSources();
    } catch (error) {
      message.error((error as Error).message || '删除失败');
    }
  };

  const openTaskModal = (task?: CollectTask) => {
    setEditingTask(task || null);
    taskForm.resetFields();
    if (task) {
      taskForm.setFieldsValue({
        taskCode: task.taskCode,
        taskName: task.taskName,
        sourceId: task.sourceId,
        adapter: task.adapter,
        intervalMin: task.intervalMin,
        metricCodes: Array.isArray(task.metricCodes)
          ? task.metricCodes.join(',')
          : task.metricCodes
            ? JSON.stringify(task.metricCodes)
            : '',
        timeoutMs: task.timeoutMs,
        retryTimes: task.retryTimes,
        status: task.status === 1,
      });
    } else {
      taskForm.setFieldsValue({
        status: true,
        intervalMin: 5,
        timeoutMs: 10000,
        retryTimes: 1,
      });
    }
    setTaskModalOpen(true);
  };

  const submitTask = async () => {
    try {
      const values = await taskForm.validateFields();
      let metricCodes: unknown = values.metricCodes;
      if (typeof values.metricCodes === 'string' && values.metricCodes.trim()) {
        metricCodes = values.metricCodes
          .split(',')
          .map((item: string) => item.trim())
          .filter(Boolean);
      }
      setTaskSubmitting(true);
      const payload = {
        taskCode: values.taskCode,
        taskName: values.taskName,
        sourceId: values.sourceId,
        adapter: values.adapter,
        intervalMin: values.intervalMin,
        metricCodes,
        timeoutMs: values.timeoutMs,
        retryTimes: values.retryTimes,
        status: values.status ? 1 : 0,
      };
      if (editingTask) {
        await updateCollectTask(editingTask.id, payload);
      } else {
        await createCollectTask(payload);
      }
      message.success(editingTask ? '任务已更新' : '任务已创建');
      setTaskModalOpen(false);
      fetchTasks();
    } catch (error) {
      if ((error as { errorFields?: unknown }).errorFields) return;
      message.error((error as Error).message || '保存失败');
    } finally {
      setTaskSubmitting(false);
    }
  };

  const handleRunTask = async (task: CollectTask) => {
    try {
      await runCollectTask(task.id);
      message.success('任务已加入执行队列');
      setTimeout(fetchTasks, 1500);
    } catch (error) {
      message.error((error as Error).message || '触发失败');
    }
  };

  const handleDeleteTask = async (task: CollectTask) => {
    try {
      await deleteCollectTask(task.id);
      message.success('任务已删除');
      fetchTasks();
    } catch (error) {
      message.error((error as Error).message || '删除失败');
    }
  };

  const sourceColumns = [
    {
      title: '采集源',
      key: 'source',
      render: (_: unknown, record: CollectSource) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.sourceName}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.sourceCode}
          </div>
        </div>
      ),
    },
    {
      title: '域',
      dataIndex: 'domainCode',
      key: 'domainCode',
      width: 90,
      render: (value: string) => <Tag>{value}</Tag>,
    },
    {
      title: '协议',
      dataIndex: 'protocol',
      key: 'protocol',
      width: 90,
      render: (value: string) => <Tag color="blue">{value}</Tag>,
    },
    {
      title: '地址',
      key: 'address',
      width: 200,
      render: (_: unknown, record: CollectSource) =>
        record.host ? `${record.host}${record.port ? `:${record.port}` : ''}` : '-',
    },
    {
      title: '资产',
      dataIndex: 'assetId',
      key: 'assetId',
      width: 140,
      render: (value: string | null) => value || '-',
    },
    {
      title: '最近测试',
      key: 'lastTest',
      width: 150,
      render: (_: unknown, record: CollectSource) => (
        <div style={{ fontSize: 12 }}>
          <div>
            {record.lastTestTime
              ? new Date(record.lastTestTime).toLocaleString('zh-CN')
              : '-'}
          </div>
          {record.lastTestResult && (
            <Tag color={record.lastTestResult === 'success' ? 'green' : 'red'}>
              {opsLabel(record.lastTestResult, OPS_STATUS_LABELS)}
            </Tag>
          )}
        </div>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 80,
      render: (value: number) => (
        <Tag color={value === 1 ? 'green' : 'default'}>
          {value === 1 ? '启用' : '禁用'}
        </Tag>
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 150,
      render: (_: unknown, record: CollectSource) => (
        <Space>
          <Tooltip title="连通性测试">
            <Button
              type="text"
              disabled={!access.canOpsExecute}
              icon={<Wifi size={14} />}
              onClick={() => handleTestSource(record)}
            />
          </Tooltip>
          <Tooltip title="编辑">
            <Button
              type="text"
              disabled={!access.canOpsWrite}
              icon={<Edit2 size={14} />}
              onClick={() => openSourceModal(record)}
            />
          </Tooltip>
          <Popconfirm
            title="确定删除该采集源？"
            onConfirm={() => handleDeleteSource(record)}
            disabled={!access.canOpsWrite}
          >
            <Tooltip title="删除">
              <Button
                type="text"
                danger
                disabled={!access.canOpsWrite}
                icon={<Trash2 size={14} />}
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const taskColumns = [
    {
      title: '任务',
      key: 'task',
      render: (_: unknown, record: CollectTask) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.taskName}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.taskCode}
          </div>
        </div>
      ),
    },
    {
      title: '采集源 ID',
      dataIndex: 'sourceId',
      key: 'sourceId',
      width: 110,
    },
    {
      title: '适配器',
      dataIndex: 'adapter',
      key: 'adapter',
      width: 100,
      render: (value: string) => <Tag color="blue">{value}</Tag>,
    },
    {
      title: '周期',
      dataIndex: 'intervalMin',
      key: 'intervalMin',
      width: 90,
      render: (value: number) => `${value} 分钟`,
    },
    {
      title: '最近执行',
      key: 'lastRun',
      width: 180,
      render: (_: unknown, record: CollectTask) => (
        <div style={{ fontSize: 12 }}>
          <div>
            {record.lastRunAt
              ? new Date(record.lastRunAt).toLocaleString('zh-CN')
              : '未执行'}
          </div>
          {record.lastStatus && (
            <Tag color={runStatusColor[record.lastStatus] || 'default'}>
              {opsLabel(record.lastStatus, OPS_STATUS_LABELS)}
            </Tag>
          )}
        </div>
      ),
    },
    {
      title: '错误',
      dataIndex: 'lastError',
      key: 'lastError',
      ellipsis: true,
      render: (value: string | null) =>
        value ? (
          <Tooltip title={value}>
            <span style={{ color: '#cf1322' }}>{value}</span>
          </Tooltip>
        ) : (
          '-'
        ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 80,
      render: (value: number) => (
        <Tag color={value === 1 ? 'green' : 'default'}>
          {value === 1 ? '启用' : '禁用'}
        </Tag>
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 150,
      render: (_: unknown, record: CollectTask) => (
        <Space>
          <Tooltip title="立即执行">
            <Button
              type="text"
              disabled={!access.canOpsExecute}
              icon={<Play size={14} />}
              onClick={() => handleRunTask(record)}
            />
          </Tooltip>
          <Tooltip title="编辑">
            <Button
              type="text"
              disabled={!access.canOpsWrite}
              icon={<Edit2 size={14} />}
              onClick={() => openTaskModal(record)}
            />
          </Tooltip>
          <Popconfirm
            title="确定删除该任务？"
            onConfirm={() => handleDeleteTask(record)}
            disabled={!access.canOpsWrite}
          >
            <Tooltip title="删除">
              <Button
                type="text"
                danger
                disabled={!access.canOpsWrite}
                icon={<Trash2 size={14} />}
              />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const logColumns = [
    {
      title: '批次',
      dataIndex: 'batchNo',
      key: 'batchNo',
      render: (value: string | null) => value || '-',
    },
    {
      title: '任务 / 源',
      key: 'scope',
      width: 140,
      render: (_: unknown, record: CollectLog) =>
        `${record.taskId ?? '-'} / ${record.sourceId ?? '-'}`,
    },
    {
      title: '开始时间',
      dataIndex: 'startTime',
      key: 'startTime',
      width: 180,
      render: (value: string) =>
        value ? new Date(value).toLocaleString('zh-CN') : '-',
    },
    {
      title: '耗时',
      dataIndex: 'costMs',
      key: 'costMs',
      width: 90,
      render: (value: number | null) => (value === null ? '-' : `${value} ms`),
    },
    {
      title: '成功 / 失败',
      key: 'counts',
      width: 120,
      render: (_: unknown, record: CollectLog) => (
        <Space size={4}>
          <Tag color="green">{record.successCount}</Tag>
          <Tag color={record.failCount > 0 ? 'red' : 'default'}>
            {record.failCount}
          </Tag>
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: string) => (
        <Tag color={runStatusColor[value] || 'default'}>
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
      ),
    },
    {
      title: '错误摘要',
      dataIndex: 'errorSummary',
      key: 'errorSummary',
      ellipsis: true,
      render: (value: string | null) => value || '-',
    },
  ];

  return (
    <PageContainer
      header={{
        title: '采集管理',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">采集源</Tag>
            <Tag color="blue">采集任务</Tag>
            <Tag color="blue">采集日志</Tag>
          </Space>
        ),
      }}
      extra={[
        <Button
          key="refresh"
          icon={<RefreshCw size={14} />}
          onClick={() => {
            fetchSources();
            fetchTasks();
            fetchLogs();
          }}
        >
          刷新
        </Button>,
      ]}
    >
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'sources',
            label: (
              <span>
                <Wifi size={14} /> 数据源
              </span>
            ),
            children: (
              <Card
                extra={
                  <Button
                    type="primary"
                    icon={<Plus size={14} />}
                    disabled={!access.canOpsWrite}
                    onClick={() => openSourceModal()}
                  >
                    新建采集源
                  </Button>
                }
              >
                <Space wrap style={{ marginBottom: 16 }}>
                  <Input.Search
                    allowClear
                    placeholder="名称 / 编码"
                    style={{ width: 220 }}
                    value={sourceKeyword}
                    onChange={(event) => setSourceKeyword(event.target.value)}
                    onSearch={() => {
                      setSourcePage(1);
                      fetchSources();
                    }}
                  />
                  <Select
                    allowClear
                    style={{ width: 120 }}
                    placeholder="所属域"
                    value={sourceDomain || undefined}
                    onChange={(value) => {
                      setSourcePage(1);
                      setSourceDomain(value || '');
                    }}
                  >
                    {domainOptions.map((value) => (
                      <Select.Option key={value} value={value}>
                        {value}
                      </Select.Option>
                    ))}
                  </Select>
                  <Select
                    allowClear
                    style={{ width: 120 }}
                    placeholder="协议"
                    value={sourceProtocol || undefined}
                    onChange={(value) => {
                      setSourcePage(1);
                      setSourceProtocol(value || '');
                    }}
                  >
                    {protocolOptions.map((value) => (
                      <Select.Option key={value} value={value}>
                        {value}
                      </Select.Option>
                    ))}
                  </Select>
                </Space>
                <Table
                  loading={sourceLoading}
                  columns={sourceColumns}
                  dataSource={sources}
                  rowKey="id"
                  pagination={{
                    current: sourcePage,
                    pageSize: sourcePageSize,
                    total: sourceTotal,
                    showSizeChanger: true,
                    showTotal: (count) => `共 ${count} 个采集源`,
                    onChange: (page, size) => {
                      setSourcePage(page);
                      setSourcePageSize(size);
                    },
                  }}
                />
              </Card>
            ),
          },
          {
            key: 'tasks',
            label: (
              <span>
                <Play size={14} /> 采集任务
              </span>
            ),
            children: (
              <Card
                extra={
                  <Button
                    type="primary"
                    icon={<Plus size={14} />}
                    disabled={!access.canOpsWrite}
                    onClick={() => openTaskModal()}
                  >
                    新建任务
                  </Button>
                }
              >
                <Space wrap style={{ marginBottom: 16 }}>
                  <Input.Search
                    allowClear
                    placeholder="任务名称 / 编码"
                    style={{ width: 220 }}
                    value={taskKeyword}
                    onChange={(event) => setTaskKeyword(event.target.value)}
                    onSearch={() => {
                      setTaskPage(1);
                      fetchTasks();
                    }}
                  />
                  <Select
                    allowClear
                    style={{ width: 120 }}
                    placeholder="状态"
                    value={taskStatus || undefined}
                    onChange={(value) => {
                      setTaskPage(1);
                      setTaskStatus(value || '');
                    }}
                  >
                    <Select.Option value="1">启用</Select.Option>
                    <Select.Option value="0">禁用</Select.Option>
                  </Select>
                </Space>
                <Table
                  loading={taskLoading}
                  columns={taskColumns}
                  dataSource={tasks}
                  rowKey="id"
                  pagination={{
                    current: taskPage,
                    pageSize: taskPageSize,
                    total: taskTotal,
                    showSizeChanger: true,
                    showTotal: (count) => `共 ${count} 个任务`,
                    onChange: (page, size) => {
                      setTaskPage(page);
                      setTaskPageSize(size);
                    },
                  }}
                />
              </Card>
            ),
          },
          {
            key: 'logs',
            label: (
              <span>
                <FileText size={14} /> 采集日志
              </span>
            ),
            children: (
              <Card>
                <Space wrap style={{ marginBottom: 16 }}>
                  <Select
                    allowClear
                    style={{ width: 140 }}
                    placeholder="执行状态"
                    value={logStatus || undefined}
                    onChange={(value) => {
                      setLogPage(1);
                      setLogStatus(value || '');
                    }}
                  >
                    <Select.Option value="success">成功</Select.Option>
                    <Select.Option value="partial">部分成功</Select.Option>
                    <Select.Option value="failed">失败</Select.Option>
                  </Select>
                </Space>
                <Table
                  loading={logLoading}
                  columns={logColumns}
                  dataSource={logs}
                  rowKey="id"
                  pagination={{
                    current: logPage,
                    pageSize: logPageSize,
                    total: logTotal,
                    showSizeChanger: true,
                    showTotal: (count) => `共 ${count} 条日志`,
                    onChange: (page, size) => {
                      setLogPage(page);
                      setLogPageSize(size);
                    },
                  }}
                />
              </Card>
            ),
          },
        ]}
      />

      <Modal
        title={editingSource ? '编辑采集源' : '新建采集源'}
        open={sourceModalOpen}
        onCancel={() => setSourceModalOpen(false)}
        onOk={submitSource}
        confirmLoading={sourceSubmitting}
        width={640}
      >
        <Form form={sourceForm} layout="vertical">
          <Space size={16} style={{ display: 'flex' }}>
            <Form.Item
              name="sourceCode"
              label="编码"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请输入采集源编码' }]}
            >
              <Input disabled={Boolean(editingSource)} placeholder="如：srv_dc01_01" />
            </Form.Item>
            <Form.Item
              name="sourceName"
              label="名称"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请输入名称' }]}
            >
              <Input placeholder="如：核心交换机" />
            </Form.Item>
          </Space>
          <Space size={16} style={{ display: 'flex' }}>
            <Form.Item
              name="domainCode"
              label="所属域"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请选择所属域' }]}
            >
              <Select>
                {domainOptions.map((value) => (
                  <Select.Option key={value} value={value}>
                    {value}
                  </Select.Option>
                ))}
              </Select>
            </Form.Item>
            <Form.Item
              name="protocol"
              label="协议"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请选择协议' }]}
            >
              <Select>
                {protocolOptions.map((value) => (
                  <Select.Option key={value} value={value}>
                    {value}
                  </Select.Option>
                ))}
              </Select>
            </Form.Item>
            <Form.Item name="status" label="启用" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Space size={16} style={{ display: 'flex' }}>
            <Form.Item name="assetId" label="资产 ID" style={{ flex: 1 }}>
              <Input placeholder="关联 ops_asset_ref.asset_id" />
            </Form.Item>
            <Form.Item name="host" label="主机" style={{ flex: 1 }}>
              <Input placeholder="IP / 域名" />
            </Form.Item>
            <Form.Item name="port" label="端口" style={{ width: 120 }}>
              <InputNumber min={1} max={65535} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item name="credentialRef" label="凭据引用">
            <Input placeholder="凭据 ID（仅存引用，不保存明文）" />
          </Form.Item>
          <Form.Item name="configJson" label="扩展配置 (JSON)">
            <Input.TextArea rows={4} placeholder='{"community": "public"}' />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={editingTask ? '编辑采集任务' : '新建采集任务'}
        open={taskModalOpen}
        onCancel={() => setTaskModalOpen(false)}
        onOk={submitTask}
        confirmLoading={taskSubmitting}
        width={640}
      >
        <Form form={taskForm} layout="vertical">
          <Space size={16} style={{ display: 'flex' }}>
            <Form.Item
              name="taskCode"
              label="编码"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请输入任务编码' }]}
            >
              <Input disabled={Boolean(editingTask)} placeholder="如：task_srv_5min" />
            </Form.Item>
            <Form.Item
              name="taskName"
              label="名称"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请输入任务名称' }]}
            >
              <Input />
            </Form.Item>
          </Space>
          <Space size={16} style={{ display: 'flex' }}>
            <Form.Item
              name="sourceId"
              label="采集源 ID"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请输入采集源 ID' }]}
            >
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="adapter" label="适配器" style={{ flex: 1 }}>
              <Select allowClear placeholder="默认取采集源协议">
                {protocolOptions.map((value) => (
                  <Select.Option key={value} value={value}>
                    {value}
                  </Select.Option>
                ))}
              </Select>
            </Form.Item>
            <Form.Item name="status" label="启用" valuePropName="checked">
              <Switch />
            </Form.Item>
          </Space>
          <Space size={16} style={{ display: 'flex' }}>
            <Form.Item name="intervalMin" label="周期 (分钟)" style={{ flex: 1 }}>
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="timeoutMs" label="超时 (ms)" style={{ flex: 1 }}>
              <InputNumber min={1000} step={1000} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="retryTimes" label="重试次数" style={{ flex: 1 }}>
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
          </Space>
          <Form.Item name="metricCodes" label="指标编码">
            <Input placeholder="逗号分隔，如 cpu_usage,memory_usage" />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default CollectPage;
