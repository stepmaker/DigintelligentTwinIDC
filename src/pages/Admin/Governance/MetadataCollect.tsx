import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Tabs,
  Tag,
  Typography,
  Upload,
} from 'antd';
import { Download, Play, Plus, RefreshCw, UploadCloud } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  COLLECT_CLASS_OPTIONS,
  COLLECT_MODE_OPTIONS,
  createCollectTask,
  createSource,
  deleteCollectTask,
  deleteSource,
  downloadImportErrorReport,
  downloadImportTemplate,
  getCollectLogs,
  getCollectTasks,
  getImportErrors,
  getImports,
  getSources,
  IMPORT_ENTITY_OPTIONS,
  IMPORT_MODE_OPTIONS,
  runCollectTask,
  runImportTask,
  SOURCE_TYPE_OPTIONS,
  testSource,
  toggleCollectTask,
  updateCollectTask,
  updateSource,
  uploadImport,
} from '@/services/governance/metadata';
import type {
  CollectLog,
  CollectLogQuery,
  CollectTask,
  ImportErrorRow,
  ImportQuery,
  ImportTask,
  MetadataSource,
  SourceQuery,
  TaskQuery,
} from '@/services/governance/types';

interface SourceFormValues {
  sourceCode: string;
  sourceName: string;
  sourceType: 'itop' | 'local';
  baseUrl?: string;
  authUser?: string;
  authSecretEnv?: string;
  status: number;
}

interface TaskFormValues {
  taskCode: string;
  taskName: string;
  sourceId: number;
  targetClasses: string[];
  collectMode: 'full' | 'incremental';
  intervalMin: number;
  status: number;
}

const RUN_STATUS_META: Record<string, { label: string; color: string }> = {
  success: { label: '成功', color: 'green' },
  failed: { label: '失败', color: 'red' },
  running: { label: '执行中', color: 'processing' },
  pending: { label: '待执行', color: 'default' },
};

const IMPORT_STATUS_META: Record<string, { label: string; color: string }> = {
  validated: { label: '待执行', color: 'blue' },
  invalid: { label: '预检失败', color: 'red' },
  importing: { label: '执行中', color: 'processing' },
  success: { label: '成功', color: 'green' },
  partial: { label: '部分成功', color: 'gold' },
  failed: { label: '失败', color: 'red' },
};

const COLLECT_CLASS_LABEL: Record<string, string> = Object.fromEntries(
  COLLECT_CLASS_OPTIONS.map((item) => [item.value, item.label]),
);

const IMPORT_ENTITY_VALUE_ENUM = Object.fromEntries(
  IMPORT_ENTITY_OPTIONS.map((item) => [item.value, { text: item.label }]),
);

const IMPORT_STATUS_VALUE_ENUM = Object.fromEntries(
  Object.entries(IMPORT_STATUS_META).map(([value, meta]) => [value, { text: meta.label }]),
);

interface ImportHistoryQuery extends ImportQuery {
  importCode?: string;
  fileName?: string;
}

async function readCsvFile(file: File) {
  const buffer = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('gb18030').decode(buffer);
  }
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

interface ImportPanelProps {
  canWrite: boolean;
  canExecute: boolean;
  canExport: boolean;
  source?: MetadataSource | null;
  onClearSource?: () => void;
}

const ImportPanel: React.FC<ImportPanelProps> = ({
  canWrite,
  canExecute,
  canExport,
  source,
  onClearSource,
}) => {
  const historyRef = useRef<ActionType | undefined>(undefined);
  const [entityCode, setEntityCode] = useState('cabinet');
  const [importMode, setImportMode] = useState('upsert');
  const [forceImport, setForceImport] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [currentImport, setCurrentImport] = useState<ImportTask | null>(null);
  const [errorTask, setErrorTask] = useState<ImportTask | null>(null);
  const [errors, setErrors] = useState<ImportErrorRow[]>([]);
  const [errorLoading, setErrorLoading] = useState(false);

  const canRunTask = (task: ImportTask | null) =>
    Boolean(
      task &&
        (task.runStatus === 'validated' ||
          (task.runStatus === 'invalid' && task.validCount > 0)),
    );

  useEffect(() => {
    setSelectedFile(null);
    setCurrentImport(null);
    setErrors([]);
    historyRef.current?.reload();
  }, [source?.id]);

  const openErrors = async (task: ImportTask) => {
    setErrorTask(task);
    setErrorLoading(true);
    try {
      const result = await getImportErrors(task.id, { page: 1, pageSize: 200 });
      setErrors(result.list);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setErrorLoading(false);
    }
  };

  const handleTemplate = async () => {
    try {
      const blob = await downloadImportTemplate(entityCode);
      saveBlob(blob, `导入模板_${entityCode}.csv`);
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const handlePrecheck = async () => {
    if (!selectedFile) {
      message.warning('请先选择 CSV 文件');
      return;
    }
    setBusy(true);
    try {
      const content = await readCsvFile(selectedFile);
      const task = await uploadImport({
        entityCode,
        importMode,
        fileName: selectedFile.name,
        content,
        force: forceImport,
        sourceId: source?.id,
      });
      setCurrentImport(task);
      setErrors(task.errors || []);
      if (task.runStatus === 'validated') {
        message.success(`预检通过：${task.validCount} 行可导入`);
      } else {
        message.warning(`预检完成：${task.invalidCount} 行存在错误`);
      }
      historyRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRun = async (task: ImportTask) => {
    setBusy(true);
    try {
      const updated = await runImportTask(task.id);
      setCurrentImport(updated);
      message.success(
        `导入完成：新增 ${updated.insertCount}，更新 ${updated.updateCount}，跳过 ${updated.skipCount}`,
      );
      historyRef.current?.reload();
      if (updated.invalidCount > 0) {
        const result = await getImportErrors(updated.id, { page: 1, pageSize: 200 });
        setErrors(result.list);
      }
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleReport = async (task: ImportTask) => {
    try {
      const blob = await downloadImportErrorReport(task.id);
      saveBlob(blob, `导入错误_${task.importCode}.csv`);
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const errorColumns: ProColumns<ImportErrorRow>[] = [
    { title: '行号', dataIndex: 'rowNo', width: 70 },
    { title: '字段', dataIndex: 'fieldName', width: 150 },
    { title: '值', dataIndex: 'cellValue', ellipsis: true },
    { title: '错误码', dataIndex: 'errorCode', width: 180 },
    { title: '说明', dataIndex: 'errorMessage' },
  ];

  const columns: ProColumns<ImportTask>[] = [
    { title: '批次', dataIndex: 'importCode', width: 170, copyable: true, ellipsis: true },
    {
      title: '实体',
      dataIndex: 'entityCode',
      width: 120,
      ellipsis: true,
      valueEnum: IMPORT_ENTITY_VALUE_ENUM,
    },
    { title: '文件', dataIndex: 'fileName', width: 170, ellipsis: true, hideInSearch: true },
    {
      title: '状态',
      dataIndex: 'runStatus',
      width: 100,
      valueEnum: IMPORT_STATUS_VALUE_ENUM,
      render: (_, record) => (
        <Tag color={IMPORT_STATUS_META[record.runStatus]?.color || 'default'}>
          {IMPORT_STATUS_META[record.runStatus]?.label || record.runStatus}
        </Tag>
      ),
    },
    { title: '总数', dataIndex: 'totalCount', width: 64, hideInSearch: true },
    { title: '有效', dataIndex: 'validCount', width: 64, hideInSearch: true },
    {
      title: '错误',
      dataIndex: 'invalidCount',
      width: 64,
      hideInSearch: true,
      render: (_, record) =>
        record.invalidCount > 0 ? (
          <Typography.Text type="danger">{record.invalidCount}</Typography.Text>
        ) : (
          0
        ),
    },
    {
      title: '新增/更新/跳过',
      hideInSearch: true,
      width: 130,
      render: (_, record) => `${record.insertCount}/${record.updateCount}/${record.skipCount}`,
    },
    { title: '操作人', dataIndex: 'operator', width: 90, hideInSearch: true },
    { title: '创建时间', dataIndex: 'createTime', width: 160, hideInSearch: true },
    {
      title: '操作',
      valueType: 'option',
      width: 160,
      render: (_, record) => {
        const actions: React.ReactNode[] = [];
        if (canExecute && canRunTask(record)) {
          actions.push(
            <Button key="run" type="link" size="small" onClick={() => handleRun(record)}>
              执行
            </Button>,
          );
        }
        if (record.invalidCount > 0) {
          actions.push(
            <Button key="detail" type="link" size="small" onClick={() => openErrors(record)}>
              错误明细
            </Button>,
          );
        }
        if (canExport && record.invalidCount > 0) {
          actions.push(
            <Button key="report" type="link" size="small" onClick={() => handleReport(record)}>
              错误报告
            </Button>,
          );
        }
        return actions.length ? actions : '-';
      },
    },
  ];

  const currentStatus = currentImport
    ? IMPORT_STATUS_META[currentImport.runStatus] || {
        label: currentImport.runStatus,
        color: 'default',
      }
    : null;
  const currentAlertType =
    currentImport?.runStatus === 'validated' || currentImport?.runStatus === 'success'
      ? 'success'
      : currentImport?.runStatus === 'partial'
        ? 'warning'
        : currentImport?.runStatus === 'invalid' || currentImport?.runStatus === 'failed'
          ? 'error'
          : 'info';

  return (
    <div>
      <Alert
        type="info"
        showIcon
        message="外部导入说明"
        description="按机房 → 机柜 → 服务器/网络设备的顺序导入；CSV 模板为 UTF-8 BOM，单文件不超过 10MB、5000 行。导入与 iTop 采集共用唯一键，重复导入不会产生重复资产。"
      />

      {source ? (
        <Alert
          style={{ marginTop: 12 }}
          type="success"
          showIcon
          message={`当前导入归属数据源：${source.sourceName}（${source.sourceCode}）`}
          action={
            onClearSource ? (
              <Button size="small" onClick={onClearSource}>
                使用默认
              </Button>
            ) : null
          }
        />
      ) : (
        <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
          未绑定数据源时，导入记录归属内置「外部文件导入」。
        </Typography.Text>
      )}

      <Space wrap style={{ marginTop: 16 }}>
        <Typography.Text>导入实体</Typography.Text>
        <Select
          value={entityCode}
          options={IMPORT_ENTITY_OPTIONS}
          style={{ width: 200 }}
          onChange={(value) => {
            setEntityCode(value);
            setSelectedFile(null);
            setCurrentImport(null);
            setErrors([]);
          }}
        />
        <Typography.Text>写入模式</Typography.Text>
        <Select
          value={importMode}
          options={IMPORT_MODE_OPTIONS}
          style={{ width: 170 }}
          onChange={setImportMode}
        />
        <Button icon={<Download size={16} />} onClick={handleTemplate}>
          下载模板
        </Button>
        <Checkbox checked={forceImport} onChange={(event) => setForceImport(event.target.checked)}>
          允许重复文件
        </Checkbox>
        <Upload
          accept=".csv,text/csv"
          showUploadList={false}
          disabled={!canWrite}
          beforeUpload={(file) => {
            setSelectedFile(file);
            setCurrentImport(null);
            setErrors([]);
            return false;
          }}
        >
          <Button icon={<UploadCloud size={16} />} disabled={!canWrite}>
            选择 CSV
          </Button>
        </Upload>
        <Typography.Text type="secondary">{selectedFile?.name || '未选择文件'}</Typography.Text>
        <Button
          type="primary"
          loading={busy}
          disabled={!canWrite || !selectedFile}
          onClick={handlePrecheck}
        >
          上传并预检
        </Button>
        <Button
          loading={busy}
          disabled={!canExecute || !canRunTask(currentImport)}
          onClick={() => currentImport && handleRun(currentImport)}
        >
          执行导入
        </Button>
      </Space>

      {currentImport && currentStatus ? (
        <Alert
          style={{ marginTop: 16 }}
          type={currentAlertType}
          showIcon
          message={`批次 ${currentImport.importCode} · ${currentStatus.label}`}
          description={`共 ${currentImport.totalCount} 行，有效 ${currentImport.validCount}，错误 ${currentImport.invalidCount}；新增 ${currentImport.insertCount}，更新 ${currentImport.updateCount}，跳过 ${currentImport.skipCount}。${currentImport.errorSummary || ''}`}
          action={
            currentImport.invalidCount > 0 ? (
              <Button size="small" onClick={() => openErrors(currentImport)}>
                查看错误
              </Button>
            ) : null
          }
        />
      ) : null}

      <ProTable<ImportTask, ImportHistoryQuery>
        rowKey="id"
        actionRef={historyRef}
        columns={columns}
        headerTitle="导入历史"
        search={{ labelWidth: 'auto' }}
        scroll={{ x: 1270 }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        style={{ marginTop: 16 }}
        request={async (params) => {
          try {
            const result = await getImports({
              page: params.current,
              pageSize: params.pageSize,
              entityCode: params.entityCode,
              runStatus: params.runStatus,
              sourceId: source?.id,
              keyword: params.importCode || params.fileName,
            });
            return { data: result.list, total: result.total, success: true };
          } catch (error) {
            message.error((error as Error).message);
            return { data: [], total: 0, success: false };
          }
        }}
      />

      <Drawer
        title={errorTask ? `导入错误明细 · ${errorTask.importCode}` : '导入错误明细'}
        open={Boolean(errorTask)}
        onClose={() => setErrorTask(null)}
        width={900}
        destroyOnHidden
        extra={
          errorTask && canExport && errorTask.invalidCount > 0 ? (
            <Button icon={<Download size={14} />} onClick={() => handleReport(errorTask)}>
              下载错误报告
            </Button>
          ) : null
        }
      >
        <ProTable<ImportErrorRow>
          rowKey={(record) => `${record.id ?? record.rowNo}-${record.errorCode}`}
          columns={errorColumns}
          dataSource={errors}
          loading={errorLoading}
          search={false}
          options={false}
          pagination={false}
        />
      </Drawer>
    </div>
  );
};

const MetadataCollect: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);
  const canExecute = hasPerm(PERMISSIONS.GOVERNANCE_EXECUTE);
  const canExport = hasPerm(PERMISSIONS.GOVERNANCE_EXPORT);

  const sourceActionRef = useRef<ActionType | undefined>(undefined);
  const taskActionRef = useRef<ActionType | undefined>(undefined);
  const logActionRef = useRef<ActionType | undefined>(undefined);
  const [sourceForm] = Form.useForm<SourceFormValues>();
  const [taskForm] = Form.useForm<TaskFormValues>();
  const sourceType = Form.useWatch('sourceType', sourceForm);

  const [sources, setSources] = useState<MetadataSource[]>([]);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [editingSource, setEditingSource] = useState<MetadataSource | null>(null);
  const [taskOpen, setTaskOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<CollectTask | null>(null);
  const [logTask, setLogTask] = useState<CollectTask | null>(null);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [runningId, setRunningId] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState('sources');
  const [importSource, setImportSource] = useState<MetadataSource | null>(null);

  const loadSources = async () => {
    try {
      const result = await getSources({ page: 1, pageSize: 200 });
      setSources(result.list);
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  useEffect(() => {
    loadSources();
  }, []);

  const sourceOptions = sources.map((item) => ({
    label: `${item.sourceName} (${item.sourceCode})`,
    value: item.id,
  }));
  const sourceNameOf = (id: number) =>
    sources.find((item) => item.id === id)?.sourceName ?? `#${id}`;

  const openSourceCreate = () => {
    setEditingSource(null);
    sourceForm.resetFields();
    sourceForm.setFieldsValue({ sourceType: 'itop', status: 1, authSecretEnv: 'ITOP_API_KEY' });
    setSourceOpen(true);
  };

  const openSourceEdit = (record: MetadataSource) => {
    setEditingSource(record);
    sourceForm.setFieldsValue({
      sourceCode: record.sourceCode,
      sourceName: record.sourceName,
      sourceType: record.sourceType,
      baseUrl: record.baseUrl || undefined,
      authUser: record.authUser || undefined,
      authSecretEnv: record.authSecretEnv || undefined,
      status: record.status,
    });
    setSourceOpen(true);
  };

  const openImportForSource = (record: MetadataSource) => {
    setImportSource(record);
    setActiveTab('import');
  };

  const submitSource = async () => {
    const values = await sourceForm.validateFields();
    if (editingSource) {
      await updateSource(editingSource.id, values);
      message.success('数据源已更新');
    } else {
      await createSource(values);
      message.success('数据源已创建');
    }
    setSourceOpen(false);
    sourceActionRef.current?.reload();
    await loadSources();
  };

  const openTaskCreate = () => {
    setEditingTask(null);
    taskForm.resetFields();
    taskForm.setFieldsValue({
      collectMode: 'incremental',
      intervalMin: 60,
      status: 0,
      targetClasses: ['Rack', 'Server', 'NetworkDevice'],
    });
    setTaskOpen(true);
  };

  const openTaskEdit = (record: CollectTask) => {
    setEditingTask(record);
    taskForm.setFieldsValue({
      taskCode: record.taskCode,
      taskName: record.taskName,
      sourceId: record.sourceId,
      targetClasses: record.targetClasses.split(',').filter(Boolean),
      collectMode: record.collectMode,
      intervalMin: record.intervalMin,
      status: record.status,
    });
    setTaskOpen(true);
  };

  const submitTask = async () => {
    const values = await taskForm.validateFields();
    const payload = {
      ...values,
      targetClasses: values.targetClasses.join(','),
    };
    if (editingTask) {
      await updateCollectTask(editingTask.id, payload);
      message.success('采集任务已更新');
    } else {
      await createCollectTask(payload);
      message.success('采集任务已创建');
    }
    setTaskOpen(false);
    taskActionRef.current?.reload();
  };

  const handleTest = async (record: MetadataSource) => {
    setTestingId(record.id);
    try {
      const result = await testSource(record.id);
      message.success(`${result.message}（${result.costMs}ms）`);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setTestingId(null);
      sourceActionRef.current?.reload();
    }
  };

  const handleRun = async (record: CollectTask) => {
    setRunningId(record.id);
    try {
      const result = await runCollectTask(record.id);
      message.success(
        `采集完成：共 ${result.totalCount} 条，成功 ${result.successCount} 条，机房 ${result.datacenterCount ?? 0} 个，批次 ${result.batchId}`,
      );
      taskActionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setRunningId(null);
    }
  };

  const handleToggle = async (record: CollectTask, checked: boolean) => {
    try {
      await toggleCollectTask(record.id, checked ? 1 : 0);
      message.success(checked ? '任务已启用' : '任务已停用');
      taskActionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const sourceColumns: ProColumns<MetadataSource>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '编码 / 名称' },
    },
    { title: '数据源编码', dataIndex: 'sourceCode', copyable: true, width: 150, ellipsis: true },
    { title: '数据源名称', dataIndex: 'sourceName', width: 160, ellipsis: true },
    {
      title: '类型',
      dataIndex: 'sourceType',
      width: 110,
      valueEnum: { itop: { text: 'iTop CMDB' }, local: { text: '本地数据源' } },
      render: (_, record) => (
        <Tag color={record.sourceType === 'itop' ? 'blue' : 'default'}>
          {record.sourceType === 'itop' ? 'iTop CMDB' : '本地数据源'}
        </Tag>
      ),
    },
    {
      title: '地址',
      dataIndex: 'baseUrl',
      ellipsis: true,
      width: 190,
      hideInSearch: true,
      render: (_, record) =>
        record.baseUrl || (record.sourceType === 'itop' ? '环境变量 ITOP_BASE_URL' : '-'),
    },
    {
      title: '密钥环境变量',
      dataIndex: 'authSecretEnv',
      width: 150,
      ellipsis: true,
      hideInSearch: true,
      render: (_, record) => record.authSecretEnv || '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      valueEnum: { '1': { text: '启用' }, '0': { text: '停用' } },
      render: (_, record) =>
        record.status === 1 ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>,
    },
    {
      title: '最近测试',
      dataIndex: 'lastTestResult',
      width: 180,
      hideInSearch: true,
      render: (_, record) =>
        record.lastTestTime ? (
          <Space size={6}>
            <Tag color={record.lastTestResult === 'success' ? 'green' : 'red'}>
              {record.lastTestResult === 'success' ? '通过' : '失败'}
            </Tag>
            <Typography.Text type="secondary">{record.lastTestTime}</Typography.Text>
          </Space>
        ) : (
          '-'
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 200,
      render: (_, record) => [
        record.sourceType === 'local'
          ? canWrite
            ? (
                <Button
                  key="import"
                  type="link"
                  size="small"
                  onClick={() => openImportForSource(record)}
                >
                  导入数据
                </Button>
              )
            : null
          : canExecute
            ? (
                <Button
                  key="test"
                  type="link"
                  size="small"
                  loading={testingId === record.id}
                  onClick={() => handleTest(record)}
                >
                  测试连接
                </Button>
              )
            : null,
        canWrite ? (
          <Button key="edit" type="link" size="small" onClick={() => openSourceEdit(record)}>
            编辑
          </Button>
        ) : null,
        canWrite ? (
          <Popconfirm
            key="delete"
            title="确认删除该数据源？"
            onConfirm={async () => {
              await deleteSource(record.id);
              message.success('数据源已删除');
              sourceActionRef.current?.reload();
              await loadSources();
            }}
          >
            <Button type="link" size="small" danger>
              删除
            </Button>
          </Popconfirm>
        ) : null,
      ],
    },
  ];

  const taskColumns: ProColumns<CollectTask>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '任务编码 / 名称' },
    },
    { title: '任务编码', dataIndex: 'taskCode', copyable: true, width: 150, ellipsis: true },
    { title: '任务名称', dataIndex: 'taskName', width: 160, ellipsis: true },
    {
      title: '数据源',
      dataIndex: 'sourceId',
      width: 140,
      ellipsis: true,
      valueType: 'select',
      fieldProps: { options: sourceOptions },
      render: (_, record) => record.sourceName || sourceNameOf(record.sourceId),
    },
    {
      title: '采集范围',
      dataIndex: 'targetClasses',
      width: 200,
      hideInSearch: true,
      render: (_, record) => (
        <Space size={4} wrap>
          {record.targetClasses.split(',').filter(Boolean).map((item) => (
            <Tag key={item} color="geekblue">
              {COLLECT_CLASS_LABEL[item] || item}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: '模式',
      dataIndex: 'collectMode',
      width: 90,
      hideInSearch: true,
      render: (_, record) => (
        <Tag color={record.collectMode === 'full' ? 'orange' : 'blue'}>
          {record.collectMode === 'full' ? '全量' : '增量'}
        </Tag>
      ),
    },
    { title: '间隔(分钟)', dataIndex: 'intervalMin', width: 96, hideInSearch: true },
    {
      title: '启用',
      dataIndex: 'status',
      width: 70,
      hideInSearch: true,
      render: (_, record) => (
        <Switch
          size="small"
          checked={record.status === 1}
          disabled={!canWrite}
          onChange={(checked) => handleToggle(record, checked)}
        />
      ),
    },
    {
      title: '最近执行',
      dataIndex: 'lastStatus',
      width: 220,
      hideInSearch: true,
      render: (_, record) =>
        record.lastRunAt ? (
          <Space direction="vertical" size={2}>
            <Space size={6}>
              <Tag color={RUN_STATUS_META[record.lastStatus || '']?.color}>
                {RUN_STATUS_META[record.lastStatus || '']?.label || record.lastStatus || '-'}
              </Tag>
              <Typography.Text type="secondary">{record.lastRunAt}</Typography.Text>
            </Space>
            {record.lastError ? (
              <Typography.Text type="danger" ellipsis style={{ maxWidth: 200 }}>
                {record.lastError}
              </Typography.Text>
            ) : null}
          </Space>
        ) : (
          '-'
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 190,
      render: (_, record) => [
        canExecute ? (
          <Button
            key="run"
            type="link"
            size="small"
            icon={<Play size={14} />}
            loading={runningId === record.id}
            onClick={() => handleRun(record)}
          >
            立即执行
          </Button>
        ) : null,
        <Button key="logs" type="link" size="small" onClick={() => setLogTask(record)}>
          采集日志
        </Button>,
        canWrite ? (
          <Button key="edit" type="link" size="small" onClick={() => openTaskEdit(record)}>
            编辑
          </Button>
        ) : null,
        canWrite ? (
          <Popconfirm
            key="delete"
            title="确认删除该采集任务？"
            onConfirm={async () => {
              await deleteCollectTask(record.id);
              message.success('采集任务已删除');
              taskActionRef.current?.reload();
            }}
          >
            <Button type="link" size="small" danger>
              删除
            </Button>
          </Popconfirm>
        ) : null,
      ],
    },
  ];

  const logColumns: ProColumns<CollectLog>[] = [
    { title: '批次号', dataIndex: 'batchId', copyable: true, width: 190, ellipsis: true },
    {
      title: '触发方式',
      dataIndex: 'triggerType',
      width: 90,
      render: (_, record) => (record.triggerType === 'schedule' ? '定时' : '手动'),
    },
    {
      title: '状态',
      dataIndex: 'runStatus',
      width: 90,
      render: (_, record) => (
        <Tag color={RUN_STATUS_META[record.runStatus]?.color}>
          {RUN_STATUS_META[record.runStatus]?.label || record.runStatus}
        </Tag>
      ),
    },
    { title: '总数', dataIndex: 'totalCount', width: 64 },
    { title: '成功', dataIndex: 'successCount', width: 64 },
    { title: '失败', dataIndex: 'failedCount', width: 64 },
    {
      title: '耗时',
      dataIndex: 'costMs',
      width: 80,
      render: (_, record) => (record.costMs ? `${record.costMs}ms` : '-'),
    },
    { title: '开始时间', dataIndex: 'startTime', width: 150 },
    {
      title: '结束时间',
      dataIndex: 'endTime',
      width: 150,
      render: (_, record) => record.endTime || '-',
    },
    {
      title: '错误',
      dataIndex: 'errorMessage',
      ellipsis: true,
      render: (_, record) => record.errorMessage || '-',
    },
  ];

  return (
    <PageContainer subTitle="注册数据源、配置采集任务、外部导入并查看采集/导入日志（iTop 只读）">
      <Alert
        type="info"
        showIcon
        message="采集说明"
        description="通过 iTop REST 接口 core/check 和 core/get 完成数据采集；所有密钥均从数据源配置的环境变量读取，治理库中不保存任何明文凭证。"
        style={{ marginBottom: 16 }}
      />

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'sources',
            label: '数据源',
            children: (
              <ProTable<MetadataSource, SourceQuery>
                rowKey="id"
                actionRef={sourceActionRef}
                columns={sourceColumns}
                headerTitle="数据源配置"
                search={{ labelWidth: 'auto' }}
                scroll={{ x: 1230 }}
                pagination={{ pageSize: 10, showSizeChanger: true }}
                request={async (params) => {
                  try {
                    const result = await getSources({
                      page: params.current,
                      pageSize: params.pageSize,
                      keyword: params.keyword,
                      sourceType: params.sourceType,
                      status: params.status,
                    });
                    return { data: result.list, total: result.total, success: true };
                  } catch (error) {
                    message.error((error as Error).message);
                    return { data: [], total: 0, success: false };
                  }
                }}
                toolBarRender={() =>
                  canWrite
                    ? [
                        <Button
                          key="add"
                          type="primary"
                          icon={<Plus size={16} />}
                          onClick={openSourceCreate}
                        >
                          新建数据源
                        </Button>,
                      ]
                    : []
                }
              />
            ),
          },
          {
            key: 'tasks',
            label: '采集任务',
            children: (
              <ProTable<CollectTask, TaskQuery>
                rowKey="id"
                actionRef={taskActionRef}
                columns={taskColumns}
                headerTitle="采集任务"
                search={{ labelWidth: 'auto' }}
                scroll={{ x: 1320 }}
                pagination={{ pageSize: 10, showSizeChanger: true }}
                request={async (params) => {
                  try {
                    const result = await getCollectTasks({
                      page: params.current,
                      pageSize: params.pageSize,
                      keyword: params.keyword,
                      sourceId: params.sourceId,
                      status: params.status,
                    });
                    return { data: result.list, total: result.total, success: true };
                  } catch (error) {
                    message.error((error as Error).message);
                    return { data: [], total: 0, success: false };
                  }
                }}
                toolBarRender={() =>
                  canWrite
                    ? [
                        <Button
                          key="add"
                          type="primary"
                          icon={<Plus size={16} />}
                          onClick={openTaskCreate}
                        >
                          新建任务
                        </Button>,
                      ]
                    : []
                }
              />
            ),
          },
          {
            key: 'import',
            label: '外部导入',
            children: (
              <ImportPanel
                canWrite={canWrite}
                canExecute={canExecute}
                canExport={canExport}
                source={importSource}
                onClearSource={() => setImportSource(null)}
              />
            ),
          },
        ]}
      />

      <Modal
        title={editingSource ? '编辑数据源' : '新建数据源'}
        open={sourceOpen}
        onCancel={() => setSourceOpen(false)}
        onOk={submitSource}
        width={620}
        destroyOnHidden
      >
        <Form form={sourceForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="sourceCode"
            label="数据源编码"
            rules={[
              { required: true, message: '请输入数据源编码' },
              {
                pattern: /^[a-z][a-z0-9_]{1,63}$/,
                message: '小写字母开头，仅含小写字母、数字、下划线',
              },
            ]}
          >
            <Input disabled={Boolean(editingSource)} placeholder="itop" />
          </Form.Item>
          <Form.Item
            name="sourceName"
            label="数据源名称"
            rules={[{ required: true, message: '请输入数据源名称' }]}
          >
            <Input placeholder="iTop CMDB" />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item
              name="sourceType"
              label="类型"
              rules={[{ required: true, message: '请选择类型' }]}
              style={{ flex: 1 }}
            >
              <Select options={SOURCE_TYPE_OPTIONS} />
            </Form.Item>
            <Form.Item name="status" label="状态" style={{ flex: 1 }}>
              <Select
                options={[
                  { label: '启用', value: 1 },
                  { label: '停用', value: 0 },
                ]}
              />
            </Form.Item>
          </Space>
          {sourceType === 'local' ? (
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message="本地数据源不做 iTop 采集；创建后在数据源列表点击「导入数据」，上传 CSV 并预检/执行。"
            />
          ) : null}
          {sourceType === 'itop' ? (
            <>
              <Form.Item
                name="baseUrl"
                label="iTop 地址"
                extra="留空时使用环境变量 ITOP_BASE_URL"
              >
                <Input placeholder="http://itop:80" />
              </Form.Item>
              <Space size={12} style={{ display: 'flex' }}>
                <Form.Item name="authUser" label="API 账号" style={{ flex: 1 }}>
                  <Input placeholder="留空回退 ITOP_API_USER" />
                </Form.Item>
                <Form.Item
                  name="authSecretEnv"
                  label="密钥环境变量名"
                  style={{ flex: 1 }}
                  extra="仅保存变量名，不保存密钥"
                >
                  <Input placeholder="ITOP_API_KEY" />
                </Form.Item>
              </Space>
            </>
          ) : null}
        </Form>
      </Modal>

      <Modal
        title={editingTask ? '编辑采集任务' : '新建采集任务'}
        open={taskOpen}
        onCancel={() => setTaskOpen(false)}
        onOk={submitTask}
        width={620}
        destroyOnHidden
      >
        <Form form={taskForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="taskCode"
            label="任务编码"
            rules={[
              { required: true, message: '请输入任务编码' },
              {
                pattern: /^[a-z][a-z0-9_]{1,63}$/,
                message: '小写字母开头，仅含小写字母、数字、下划线',
              },
            ]}
          >
            <Input disabled={Boolean(editingTask)} placeholder="itop_ci_collect" />
          </Form.Item>
          <Form.Item
            name="taskName"
            label="任务名称"
            rules={[{ required: true, message: '请输入任务名称' }]}
          >
            <Input placeholder="iTop CI 增量采集" />
          </Form.Item>
          <Form.Item
            name="sourceId"
            label="数据源"
            rules={[{ required: true, message: '请选择数据源' }]}
          >
            <Select options={sourceOptions} showSearch optionFilterProp="label" />
          </Form.Item>
          <Form.Item
            name="targetClasses"
            label="采集范围"
            rules={[{ required: true, message: '请选择 iTop 类' }]}
          >
            <Select mode="multiple" options={COLLECT_CLASS_OPTIONS} />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              机房资产随机柜/设备的机房编码自动注册，无需单独选择
            </Typography.Text>
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="collectMode" label="采集模式" style={{ flex: 1 }}>
              <Select options={COLLECT_MODE_OPTIONS} />
            </Form.Item>
            <Form.Item name="intervalMin" label="间隔(分钟)" style={{ flex: 1 }}>
              <InputNumber min={1} max={1440} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="status" label="状态" style={{ flex: 1 }}>
              <Select
                options={[
                  { label: '启用', value: 1 },
                  { label: '停用', value: 0 },
                ]}
              />
            </Form.Item>
          </Space>
        </Form>
      </Modal>

      <Drawer
        title={`采集日志 · ${logTask?.taskName ?? ''}`}
        open={Boolean(logTask)}
        onClose={() => setLogTask(null)}
        width={1120}
        destroyOnHidden
        extra={
          <Button
            icon={<RefreshCw size={14} />}
            onClick={() => logActionRef.current?.reload()}
          >
            刷新
          </Button>
        }
      >
        {logTask ? (
          <ProTable<CollectLog, CollectLogQuery>
            key={logTask.id}
            rowKey="id"
            actionRef={logActionRef}
            columns={logColumns}
            search={false}
            options={false}
            scroll={{ x: 1120 }}
            pagination={{ pageSize: 10, showSizeChanger: true }}
            request={async (params) => {
              try {
                const result = await getCollectLogs({
                  taskId: logTask.id,
                  page: params.current,
                  pageSize: params.pageSize,
                  runStatus: params.runStatus,
                });
                return { data: result.list, total: result.total, success: true };
              } catch (error) {
                message.error((error as Error).message);
                return { data: [], total: 0, success: false };
              }
            }}
          />
        ) : null}
      </Drawer>
    </PageContainer>
  );
};

export default MetadataCollect;
