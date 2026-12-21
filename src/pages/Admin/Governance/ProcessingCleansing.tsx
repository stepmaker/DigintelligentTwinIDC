import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { useEffect, useState } from 'react';
import {
  ASSET_FIELD_OPTIONS,
  ENTITY_FIELD_OPTIONS,
  PROCESSING_ENTITY_OPTIONS,
  createCleanJob,
  createCleanRule,
  deleteCleanJob,
  deleteCleanRule,
  dryRunCleanJob,
  getCleanJobs,
  getCleanResult,
  getCleanResults,
  getCleanRuleConstants,
  getCleanRules,
  runCleanJob,
  updateCleanJob,
  updateCleanRule,
  type CleanJob,
  type CleanRule,
  type CleanRunResult,
} from '@/services/governance/processing';

const RULE_TYPE_LABEL: Record<string, string> = {
  trim: '去首尾空格',
  upper: '转大写',
  lower: '转小写',
  ip_normalize: 'IPv4 归一化',
  default_value: '空值填充',
  regex_replace: '正则替换',
  enum_map: '枚举映射',
  truncate: '超长截断',
  replace: '文本替换',
};

const STATUS_LABEL: Record<string, string> = {
  success: '成功',
  failed: '失败',
  running: '执行中',
  pending: '等待中',
};

const RULE_TYPE_OPTIONS = [
  { label: '去首尾空格', value: 'trim' },
  { label: '转大写', value: 'upper' },
  { label: '转小写', value: 'lower' },
  { label: 'IPv4 归一化', value: 'ip_normalize' },
  { label: '空值填充', value: 'default_value' },
  { label: '正则替换', value: 'regex_replace' },
  { label: '枚举映射', value: 'enum_map' },
  { label: '超长截断', value: 'truncate' },
  { label: '文本替换', value: 'replace' },
];

const FIELD_LABELS = Object.fromEntries(ASSET_FIELD_OPTIONS.map((item) => [item.value, item.label]));

const ProcessingCleansing: React.FC = () => {
  const [jobs, setJobs] = useState<CleanJob[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [keyword, setKeyword] = useState('');
  const [selectedJob, setSelectedJob] = useState<CleanJob | null>(null);
  const [rules, setRules] = useState<CleanRule[]>([]);
  const [ruleConstants, setRuleConstants] = useState<string[]>([]);
  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<CleanJob | null>(null);
  const [jobForm] = Form.useForm();
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<CleanRule | null>(null);
  const [ruleForm] = Form.useForm();
  const selectedRuleType = Form.useWatch('ruleType', ruleForm);
  const entityFieldOptions = selectedJob
    ? ENTITY_FIELD_OPTIONS[selectedJob.entityCode] || ASSET_FIELD_OPTIONS
    : ASSET_FIELD_OPTIONS;
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<CleanRunResult | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const [history, setHistory] = useState<CleanRunResult[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [activeTab, setActiveTab] = useState('rules');

  const refresh = async () => {
    setLoading(true);
    try {
      const res = await getCleanJobs({ page, pageSize, keyword });
      setJobs(res.list);
      setTotal(res.total);
      if (selectedJob) {
        const current = res.list.find((item) => item.id === selectedJob.id);
        if (current) setSelectedJob(current);
      }
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setLoading(false);
    }
  };

  const loadRules = async (jobId: number) => {
    try {
      setRules(await getCleanRules(jobId));
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const loadHistory = async (jobId: number, targetPage = historyPage) => {
    setHistoryLoading(true);
    try {
      const result = await getCleanResults({ jobId, page: targetPage, pageSize: 10 });
      setHistory(result.list);
      setHistoryTotal(result.total);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    void refresh();
  }, [page, pageSize, keyword]);

  useEffect(() => {
    getCleanRuleConstants()
      .then((constants) => setRuleConstants(constants.ruleTypes))
      .catch(() => setRuleConstants(RULE_TYPE_OPTIONS.map((item) => item.value)));
  }, []);

  useEffect(() => {
    if (selectedJob && activeTab === 'history') void loadHistory(selectedJob.id, historyPage);
  }, [selectedJob?.id, activeTab, historyPage]);

  const openCreateJob = () => {
    setEditingJob(null);
    jobForm.resetFields();
    jobForm.setFieldsValue({ status: 0, intervalMin: 0 });
    setJobModalOpen(true);
  };

  const openEditJob = (job: CleanJob) => {
    setEditingJob(job);
    jobForm.setFieldsValue(job);
    setJobModalOpen(true);
  };

  const submitJob = async () => {
    const values = await jobForm.validateFields();
    try {
      if (editingJob) {
        await updateCleanJob(editingJob.id, values);
        message.success('更新成功');
      } else {
        await createCleanJob(values);
        message.success('创建成功');
      }
      setJobModalOpen(false);
      await refresh();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const handleDeleteJob = async (job: CleanJob) => {
    try {
      await deleteCleanJob(job.id);
      message.success('已删除');
      if (selectedJob?.id === job.id) {
        setSelectedJob(null);
        setRules([]);
        setHistory([]);
      }
      await refresh();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const handleSelectJob = async (job: CleanJob) => {
    setSelectedJob(job);
    setRunResult(null);
    setHistoryPage(1);
    await loadRules(job.id);
  };

  const openCreateRule = () => {
    if (!selectedJob) {
      message.warning('请先选中一个清洗任务');
      return;
    }
    setEditingRule(null);
    ruleForm.resetFields();
    ruleForm.setFieldsValue({
      status: 1,
      sortNo: 0,
      ruleType: 'trim',
      targetField: entityFieldOptions[0]?.value || 'asset_name',
    });
    setRuleModalOpen(true);
  };

  const openEditRule = (rule: CleanRule) => {
    setEditingRule(rule);
    ruleForm.setFieldsValue({
      ...rule,
      mappingText: rule.paramsJson?.mapping ? JSON.stringify(rule.paramsJson.mapping, null, 2) : '',
    });
    setRuleModalOpen(true);
  };

  const submitRule = async () => {
    if (!selectedJob) return;
    const values = await ruleForm.validateFields();
    const paramsJson = { ...(values.paramsJson || {}) };
    if (values.ruleType === 'enum_map') {
      try {
        paramsJson.mapping = JSON.parse(values.mappingText || '{}');
      } catch {
        message.error('枚举映射必须是合法 JSON 对象');
        return;
      }
    }
    delete values.mappingText;
    values.paramsJson = paramsJson;
    try {
      if (editingRule) {
        await updateCleanRule(selectedJob.id, editingRule.id, values);
        message.success('更新成功');
      } else {
        await createCleanRule(selectedJob.id, values);
        message.success('创建成功');
      }
      setRuleModalOpen(false);
      await loadRules(selectedJob.id);
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const handleRun = async (job: CleanJob, dryRun: boolean) => {
    setRunning(true);
    try {
      await handleSelectJob(job);
      const result = dryRun ? await dryRunCleanJob(job.id) : await runCleanJob(job.id);
      setSelectedJob(job);
      setRunResult(result);
      setResultOpen(true);
      message.success(dryRun ? `预演完成：${result.changed} 条资产将变更` : `清洗完成：${result.changed} 条资产已变更`);
      await refresh();
      if (!dryRun) await loadHistory(job.id, 1);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setRunning(false);
    }
  };

  const showResult = async (result: CleanRunResult) => {
    try {
      const detail = result.resultId && !result.changes ? await getCleanResult(result.resultId) : result;
      setRunResult(detail);
      setResultOpen(true);
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const jobColumns = [
    { title: '任务编码', dataIndex: 'jobCode', width: 170 },
    { title: '任务名称', dataIndex: 'jobName', width: 190 },
    {
      title: '目标实体',
      dataIndex: 'entityCode',
      width: 120,
      render: (value: string) => <Tag color="blue">{PROCESSING_ENTITY_OPTIONS.find((item) => item.value === value)?.label || value}</Tag>,
    },
    {
      title: '调度',
      dataIndex: 'intervalMin',
      width: 110,
      render: (value: number, row: CleanJob) => row.status === 1 && value > 0 ? <Tag color="cyan">每 {value} 分钟</Tag> : <Tag>仅手动</Tag>,
    },
    {
      title: '最近结果',
      dataIndex: 'lastStatus',
      width: 100,
      render: (value: string | null) =>
        value ? (
          <Tag color={value === 'success' ? 'green' : value === 'failed' ? 'red' : 'blue'}>
            {STATUS_LABEL[value] ?? value}
          </Tag>
        ) : '-',
    },
    { title: '上次执行', dataIndex: 'lastRunAt', width: 170, render: (value: string) => value || '-' },
    {
      title: '操作',
      key: 'action',
      width: 330,
      render: (_: unknown, row: CleanJob) => (
        <Space size={4}>
          <Button size="small" onClick={() => handleSelectJob(row)}>规则</Button>
          <Button size="small" icon={<ThunderboltOutlined />} loading={running} onClick={() => handleRun(row, true)}>预演</Button>
          <Button size="small" type="primary" ghost icon={<PlayCircleOutlined />} loading={running} onClick={() => handleRun(row, false)}>执行</Button>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEditJob(row)} />
          <Popconfirm title="确认删除该任务及其规则？" onConfirm={() => handleDeleteJob(row)}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const ruleColumns = [
    { title: '顺序', dataIndex: 'sortNo', width: 70 },
    { title: '规则类型', dataIndex: 'ruleType', width: 170, render: (value: string) => <Tag color="purple">{RULE_TYPE_LABEL[value] ?? value}</Tag> },
    { title: '目标字段', dataIndex: 'targetField', width: 170, render: (value: string) => FIELD_LABELS[value] || value },
    {
      title: '参数',
      dataIndex: 'paramsJson',
      render: (value: Record<string, unknown> | null) => <Typography.Text code>{value && Object.keys(value).length ? JSON.stringify(value) : '无'}</Typography.Text>,
    },
    { title: '状态', dataIndex: 'status', width: 90, render: (value: number) => value === 1 ? <Tag color="green">启用</Tag> : <Tag>停用</Tag> },
    {
      title: '操作',
      key: 'action',
      width: 120,
      render: (_: unknown, row: CleanRule) => (
        <Space>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEditRule(row)} />
          <Popconfirm title="确认删除该规则？" onConfirm={async () => {
            if (!selectedJob) return;
            await deleteCleanRule(selectedJob.id, row.id);
            message.success('已删除');
            await loadRules(selectedJob.id);
          }}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const changeRows = (runResult?.changes || []).flatMap((asset) =>
    asset.changes.map((change, index) => ({
      key: `${asset.assetId}-${change.field}-${index}`,
      assetId: asset.assetId,
      assetCode: asset.assetCode,
      assetName: asset.assetName,
      ...change,
    })),
  );

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        message="采集后清洗，先预演再执行"
        description="清洗范围与数据采集、质量校验保持一致。规则按顺序执行；预演不写资产，正式执行保留逐字段变更明细和血缘。"
        style={{ marginBottom: 16 }}
      />
      <Card
        title="清洗任务"
        extra={
          <Space wrap>
            <Input.Search allowClear placeholder="搜索任务编码 / 名称" style={{ width: 240 }} onSearch={(value) => { setPage(1); setKeyword(value); }} />
            <Button icon={<ReloadOutlined />} onClick={refresh} />
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreateJob}>新建任务</Button>
          </Space>
        }
      >
        <Table<CleanJob>
          rowKey="id"
          loading={loading}
          rowClassName={(row) => selectedJob?.id === row.id ? 'ant-table-row-selected' : ''}
          columns={jobColumns}
          dataSource={jobs}
          scroll={{ x: 1200 }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            onChange: (nextPage, nextPageSize) => { setPage(nextPage); setPageSize(nextPageSize); },
          }}
        />
      </Card>

      {selectedJob && (
        <Card
          title={<Space><span>{selectedJob.jobName}</span><Tag>{selectedJob.jobCode}</Tag></Space>}
          style={{ marginTop: 16 }}
          extra={
            <Space>
              <Button icon={<ThunderboltOutlined />} loading={running} onClick={() => handleRun(selectedJob, true)} disabled={!rules.some((rule) => rule.status === 1)}>预演</Button>
              <Button type="primary" icon={<PlayCircleOutlined />} loading={running} onClick={() => handleRun(selectedJob, false)} disabled={!rules.some((rule) => rule.status === 1)}>立即执行</Button>
              <Button icon={<PlusOutlined />} onClick={openCreateRule}>新增规则</Button>
            </Space>
          }
        >
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            items={[
              {
                key: 'rules',
                label: `规则编排 (${rules.length})`,
                children: <Table<CleanRule> rowKey="id" columns={ruleColumns} dataSource={rules} pagination={false} />,
              },
              {
                key: 'history',
                label: '执行记录',
                children: (
                  <Table<CleanRunResult>
                    rowKey={(row) => row.resultId || row.batchId}
                    loading={historyLoading}
                    dataSource={history}
                    columns={[
                      { title: '批次', dataIndex: 'batchId', width: 190 },
                      { title: '执行时间', dataIndex: 'startTime', width: 180, render: (value: string, row) => value || row.createTime || '-' },
                      { title: '资产数', dataIndex: 'total', width: 90 },
                      { title: '变更资产', dataIndex: 'changed', width: 100 },
                      { title: '变更字段', dataIndex: 'changeCount', width: 100, render: (value: number, row) => value ?? row.changes?.reduce((sum, item) => sum + item.changes.length, 0) ?? '-' },
                      { title: '操作人', dataIndex: 'operator', width: 100 },
                      { title: '状态', dataIndex: 'status', width: 90, render: (value: string) => <Tag color={value === 'success' ? 'green' : 'default'}>{STATUS_LABEL[value || 'success'] ?? value}</Tag> },
                      { title: '操作', key: 'action', width: 110, render: (_: unknown, row: CleanRunResult) => <Button type="link" size="small" onClick={() => showResult(row)}>变更明细</Button> },
                    ]}
                    pagination={{ current: historyPage, pageSize: 10, total: historyTotal, onChange: setHistoryPage }}
                  />
                ),
              },
            ]}
          />
        </Card>
      )}

      <Modal open={jobModalOpen} title={editingJob ? '编辑清洗任务' : '新建清洗任务'} onCancel={() => setJobModalOpen(false)} onOk={submitJob} destroyOnHidden>
        <Form form={jobForm} layout="vertical">
          <Form.Item name="jobCode" label="任务编码" rules={[{ required: true, pattern: /^[a-z][a-z0-9_]{1,63}$/, message: '小写字母开头，仅含小写字母、数字、下划线' }]}>
            <Input placeholder="clean_server_01" disabled={Boolean(editingJob)} />
          </Form.Item>
          <Form.Item name="jobName" label="任务名称" rules={[{ required: true }]}><Input placeholder="服务器资产清洗" /></Form.Item>
          <Form.Item name="entityCode" label="目标实体" rules={[{ required: true }]}>
            <Select options={PROCESSING_ENTITY_OPTIONS} showSearch placeholder="选择资产实体" />
          </Form.Item>
          <Form.Item name="status" label="调度状态" extra="启用且间隔大于 0 时由调度器自动执行">
            <Select options={[{ label: '停用', value: 0 }, { label: '启用', value: 1 }]} />
          </Form.Item>
          <Form.Item name="intervalMin" label="调度间隔（分钟，0=仅手动）"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
        </Form>
      </Modal>

      <Modal open={ruleModalOpen} title={editingRule ? '编辑清洗规则' : '新建清洗规则'} onCancel={() => setRuleModalOpen(false)} onOk={submitRule} destroyOnHidden width={620}>
        <Form form={ruleForm} layout="vertical">
          <Form.Item name="ruleType" label="规则类型" rules={[{ required: true }]}>
            <Select options={RULE_TYPE_OPTIONS.filter((item) => ruleConstants.length === 0 || ruleConstants.includes(item.value))} />
          </Form.Item>
          <Form.Item
            name="targetField"
            label="目标字段"
            rules={[{ required: true }]}
            extra={selectedJob ? `仅列出「${selectedJob.jobName}」目标实体可清洗的字段` : undefined}
          >
            <Select options={entityFieldOptions} showSearch />
          </Form.Item>
          {selectedRuleType === 'default_value' && (
            <Form.Item name={['paramsJson', 'value']} label="为空时填充的默认值" rules={[{ required: true }]}><Input placeholder="如：未知" /></Form.Item>
          )}
          {selectedRuleType === 'regex_replace' && (
            <>
              <Form.Item name={['paramsJson', 'pattern']} label="正则 pattern" rules={[{ required: true }]}><Input placeholder="如：\\s+" /></Form.Item>
              <Form.Item name={['paramsJson', 'replacement']} label="替换字符串"><Input placeholder="如：_" /></Form.Item>
              <Form.Item name={['paramsJson', 'flags']} label="正则 flags"><Input placeholder="g" /></Form.Item>
            </>
          )}
          {selectedRuleType === 'enum_map' && (
            <Form.Item name="mappingText" label="枚举映射（JSON 对象）" rules={[{ required: true }]} extra="键为原值，值为清洗后的标准值；未配置的值保持不变">
              <Input.TextArea rows={6} placeholder={'{\n  "在用": "in_use",\n  "在线": "active"\n}'} />
            </Form.Item>
          )}
          {selectedRuleType === 'truncate' && (
            <Form.Item
              name={['paramsJson', 'maxLength']}
              label="最大长度"
              rules={[{ required: true, message: '请输入 1-512 的整数' }]}
            >
              <InputNumber min={1} max={512} style={{ width: '100%' }} placeholder="如：64" />
            </Form.Item>
          )}
          {selectedRuleType === 'replace' && (
            <>
              <Form.Item
                name={['paramsJson', 'from']}
                label="查找内容"
                rules={[{ required: true, message: '请输入要替换的文本' }]}
              >
                <Input placeholder="如： -" />
              </Form.Item>
              <Form.Item name={['paramsJson', 'to']} label="替换为">
                <Input placeholder="留空表示删除匹配内容" />
              </Form.Item>
            </>
          )}
          {selectedRuleType === 'ip_normalize' && <Alert type="info" showIcon message="仅规范化合法 IPv4；非法 IP 不会被改写，将由质量校验规则报告。" />}
          <Form.Item name="sortNo" label="执行顺序"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="status" label="规则状态"><Select options={[{ label: '停用', value: 0 }, { label: '启用', value: 1 }]} /></Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={runResult?.dryRun ? '清洗预演明细（未写入）' : '清洗执行明细'}
        open={resultOpen}
        onClose={() => setResultOpen(false)}
        width={1000}
      >
        {runResult && (
          <>
            <Alert
              type={runResult.dryRun ? 'warning' : 'success'}
              showIcon
              message={runResult.message}
              description={`批次 ${runResult.batchId} · 资产 ${runResult.total} · 变更资产 ${runResult.changed} · 变更字段 ${changeRows.length} · 耗时 ${runResult.costMs ?? 0}ms`}
              style={{ marginBottom: 16 }}
            />
            <Table
              rowKey="key"
              dataSource={changeRows}
              locale={{ emptyText: '没有字段需要变更' }}
              columns={[
                { title: '资产编码', dataIndex: 'assetCode', width: 150 },
                { title: '资产名称', dataIndex: 'assetName', width: 180 },
                { title: '字段', dataIndex: 'field', width: 160, render: (value: string) => FIELD_LABELS[value] || value },
                { title: '变更前', dataIndex: 'before', render: (value: unknown) => <Typography.Text delete={Boolean(value)}>{String(value ?? '(空)')}</Typography.Text> },
                { title: '变更后', dataIndex: 'after', render: (value: unknown) => <Typography.Text type="success">{String(value ?? '(空)')}</Typography.Text> },
              ]}
              pagination={{ pageSize: 20, showTotal: (count) => `共 ${count} 项字段变更` }}
            />
          </>
        )}
      </Drawer>
    </PageContainer>
  );
};

export default ProcessingCleansing;
