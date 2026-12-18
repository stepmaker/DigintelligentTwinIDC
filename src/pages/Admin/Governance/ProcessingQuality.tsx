import { Line } from '@ant-design/charts';
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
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
} from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { getRules } from '@/services/governance/standard';
import type { BusinessRule } from '@/services/governance/types';
import {
  PROCESSING_ENTITY_OPTIONS,
  createQualityJob,
  deleteQualityJob,
  getQualityJobs,
  getQualityResult,
  getQualityResults,
  runQualityJob,
  updateQualityJob,
  type QualityIssue,
  type QualityJob,
  type QualityResult,
  type QualityRunResult,
} from '@/services/governance/processing';

const RULE_TYPE_LABELS: Record<string, string> = {
  required: '完整性',
  unique: '唯一性',
  range: '有效性',
  regex: '格式规范',
  enum: '值域约束',
  cross_source: '引用一致性',
  timeliness: '时效性',
  accessibility: '可访问性',
};

function ruleMatchesEntity(rule: BusinessRule, entityCode?: string) {
  if (!entityCode) return true;
  if (entityCode === 'server') return rule.targetEntity === 'server' || rule.targetEntity === 'device';
  if (entityCode === 'network_device') {
    return ['network_device', 'network', 'device'].includes(rule.targetEntity);
  }
  return rule.targetEntity === entityCode;
}

const ProcessingQuality: React.FC = () => {
  const [jobs, setJobs] = useState<QualityJob[]>([]);
  const [allJobs, setAllJobs] = useState<QualityJob[]>([]);
  const [businessRules, setBusinessRules] = useState<BusinessRule[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [runningId, setRunningId] = useState<number>();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [keyword, setKeyword] = useState('');
  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<QualityJob | null>(null);
  const [jobForm] = Form.useForm();
  const selectedEntity = Form.useWatch('entityCode', jobForm);
  const [runResult, setRunResult] = useState<QualityRunResult | null>(null);
  const [results, setResults] = useState<QualityResult[]>([]);
  const [resultTotal, setResultTotal] = useState(0);
  const [resultPage, setResultPage] = useState(1);
  const [resultPageSize, setResultPageSize] = useState(10);
  const [resultLoading, setResultLoading] = useState(false);
  const [resultJobId, setResultJobId] = useState<number>();
  const [detail, setDetail] = useState<QualityResult | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const refreshJobs = async () => {
    setLoading(true);
    try {
      const [res, all] = await Promise.all([
        getQualityJobs({ page, pageSize, keyword }),
        getQualityJobs({ page: 1, pageSize: 200 }),
      ]);
      setJobs(res.list);
      setTotal(res.total);
      setAllJobs(all.list);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setLoading(false);
    }
  };

  const refreshResults = async () => {
    setResultLoading(true);
    try {
      const res = await getQualityResults({ page: resultPage, pageSize: resultPageSize, jobId: resultJobId });
      setResults(res.list);
      setResultTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setResultLoading(false);
    }
  };

  useEffect(() => {
    void refreshJobs();
  }, [page, pageSize, keyword]);

  useEffect(() => {
    void refreshResults();
  }, [resultPage, resultPageSize, resultJobId]);

  useEffect(() => {
    getRules({ page: 1, pageSize: 500 })
      .then((result) => setBusinessRules(result.list))
      .catch((error) => message.error(`业务规则加载失败：${(error as Error).message}`));
  }, []);

  const openCreateJob = () => {
    setEditingJob(null);
    jobForm.resetFields();
    jobForm.setFieldsValue({ status: 0, intervalMin: 0, ruleIds: [], entityCode: 'device' });
    setJobModalOpen(true);
  };

  const openEditJob = (job: QualityJob) => {
    setEditingJob(job);
    jobForm.setFieldsValue(job);
    setJobModalOpen(true);
  };

  const submitJob = async () => {
    const values = await jobForm.validateFields();
    try {
      if (editingJob) {
        await updateQualityJob(editingJob.id, values);
        message.success('更新成功');
      } else {
        await createQualityJob(values);
        message.success('创建成功');
      }
      setJobModalOpen(false);
      await refreshJobs();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const handleRun = async (job: QualityJob) => {
    setRunningId(job.id);
    try {
      const result = await runQualityJob(job.id);
      setRunResult(result);
      message.success(`质量评分 ${result.score}，失败资产 ${result.failCount}`);
      setResultJobId(job.id);
      setResultPage(1);
      await Promise.all([refreshJobs(), refreshResults()]);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setRunningId(undefined);
    }
  };

  const openDetail = async (record: QualityResult) => {
    setDetail(record);
    setDetailLoading(true);
    try {
      setDetail(await getQualityResult(record.id));
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setDetailLoading(false);
    }
  };

  const availableRules = businessRules.filter((rule) => rule.status === 1 && ruleMatchesEntity(rule, selectedEntity));
  const trendData = [...results]
    .sort((a, b) => String(a.startTime).localeCompare(String(b.startTime)))
    .map((item) => ({ time: item.startTime, score: Number(item.score), batch: item.batchId }));

  const jobColumns = [
    { title: '任务编码', dataIndex: 'jobCode', width: 170 },
    { title: '任务名称', dataIndex: 'jobName', width: 180 },
    {
      title: '目标实体',
      dataIndex: 'entityCode',
      width: 110,
      render: (value: string) => <Tag color="blue">{PROCESSING_ENTITY_OPTIONS.find((item) => item.value === value)?.label || value}</Tag>,
    },
    { title: '规则', dataIndex: 'ruleIds', width: 75, render: (value: number[]) => `${value?.length || 0} 条` },
    {
      title: '上次得分',
      dataIndex: 'lastScore',
      width: 100,
      render: (value: number | null) => value === null || value === undefined ? '-' : <Tag color={value >= 90 ? 'green' : value >= 60 ? 'orange' : 'red'}>{value.toFixed(2)}</Tag>,
    },
    {
      title: '调度',
      dataIndex: 'intervalMin',
      width: 110,
      render: (value: number, row: QualityJob) => row.status === 1 && value > 0 ? `每 ${value} 分钟` : '仅手动',
    },
    { title: '上次执行', dataIndex: 'lastRunAt', width: 165, render: (value: string) => value || '-' },
    {
      title: '操作',
      key: 'action',
      width: 285,
      render: (_: unknown, row: QualityJob) => (
        <Space size={4}>
          <Button size="small" type="primary" ghost icon={<PlayCircleOutlined />} loading={runningId === row.id} onClick={() => handleRun(row)}>执行</Button>
          <Button size="small" onClick={() => { setResultJobId(row.id); setResultPage(1); }}>结果</Button>
          <Button size="small" icon={<EditOutlined />} onClick={() => openEditJob(row)} />
          <Popconfirm title="确认删除该质量任务？" onConfirm={async () => {
            await deleteQualityJob(row.id);
            message.success('已删除');
            await refreshJobs();
          }}>
            <Button size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const resultColumns = [
    { title: '批次', dataIndex: 'batchId', width: 180 },
    { title: '任务', dataIndex: 'jobName', width: 160, render: (value: string) => value || '-' },
    { title: '资产', dataIndex: 'totalCount', width: 75 },
    { title: '通过', dataIndex: 'passCount', width: 75, render: (value: number) => <Typography.Text type="success">{value}</Typography.Text> },
    { title: '失败', dataIndex: 'failCount', width: 75, render: (value: number) => <Typography.Text type="danger">{value}</Typography.Text> },
    {
      title: '质量分',
      dataIndex: 'score',
      width: 100,
      render: (value: number) => <Tag color={value >= 90 ? 'green' : value >= 60 ? 'orange' : 'red'}>{Number(value).toFixed(2)}</Tag>,
    },
    { title: '问题数', dataIndex: 'issueCount', width: 85 },
    { title: '开始时间', dataIndex: 'startTime', width: 170 },
    { title: '操作', key: 'action', width: 90, render: (_: unknown, row: QualityResult) => <Button type="link" size="small" onClick={() => openDetail(row)}>校验明细</Button> },
  ];

  const issueColumns = [
    { title: '资产编码', dataIndex: 'assetCode', width: 140, render: (value: string, row: QualityIssue) => value || `资产 #${row.assetId}` },
    { title: '规则', dataIndex: 'ruleName', width: 170, render: (value: string, row: QualityIssue) => <Space direction="vertical" size={0}><span>{value}</span><Typography.Text type="secondary">{RULE_TYPE_LABELS[row.ruleType] || row.ruleType}</Typography.Text></Space> },
    { title: '字段', dataIndex: 'field', width: 140 },
    { title: '实际值', dataIndex: 'value', width: 140, render: (value: unknown) => String(value ?? '(空)') },
    { title: '问题说明', dataIndex: 'message', width: 240 },
    {
      title: '修复建议',
      dataIndex: 'suggestion',
      width: 230,
      render: (value: string, row: QualityIssue) => value || (row.ruleType === 'required' ? '补充必填字段后重新执行校验' : row.ruleType === 'cross_source' ? '修正引用编码或先采集被引用资产' : '按规则配置修正后重新执行校验'),
    },
    {
      title: '定位',
      key: 'action',
      width: 90,
      fixed: 'right' as const,
      render: (_: unknown, row: QualityIssue) => <Button size="small" type="link" href={`/governance/processing/lineage?nodeType=asset&nodeId=${row.assetId}`}>查看血缘</Button>,
    },
  ];

  return (
    <PageContainer>
      <Alert
        type="info"
        showIcon
        message="完整性、唯一性、有效性与跨源引用一致性统一校验"
        description="规则来自业务规则库；评分 = 100 - Σ(规则权重 × 违规率 × 100)。可先完成数据采集和清洗，再执行校验并追踪问题资产血缘。"
        style={{ marginBottom: 16 }}
      />

      {runResult && (
        <Card style={{ marginBottom: 16 }} title="最近一次校验" extra={<Button size="small" onClick={() => setRunResult(null)}>关闭</Button>}>
          <Row gutter={16}>
            <Col xs={12} md={4}><Statistic title="质量评分" value={runResult.score} precision={2} suffix="/100" valueStyle={{ color: runResult.score >= 90 ? '#52c41a' : runResult.score >= 60 ? '#fa8c16' : '#ff4d4f' }} /></Col>
            <Col xs={12} md={4}><Statistic title="资产总数" value={runResult.total} /></Col>
            <Col xs={12} md={4}><Statistic title="通过" value={runResult.passCount} valueStyle={{ color: '#52c41a' }} /></Col>
            <Col xs={12} md={4}><Statistic title="失败" value={runResult.failCount} valueStyle={{ color: '#ff4d4f' }} /></Col>
            <Col xs={12} md={4}><Statistic title="覆盖规则" value={runResult.coveredRuleCount} /></Col>
            <Col xs={12} md={4}><Statistic title="耗时 (ms)" value={runResult.costMs} /></Col>
          </Row>
          {runResult.message && <Alert type="warning" showIcon message={runResult.message} style={{ marginTop: 16 }} />}
        </Card>
      )}

      <Card
        title="质量任务"
        extra={
          <Space wrap>
            <Input.Search allowClear placeholder="搜索任务编码 / 名称" style={{ width: 230 }} onSearch={(value) => { setPage(1); setKeyword(value); }} />
            <Button href="/governance/standard/rules">维护规则库</Button>
            <Button icon={<ReloadOutlined />} onClick={refreshJobs} />
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreateJob}>新建任务</Button>
          </Space>
        }
      >
        <Table<QualityJob>
          rowKey="id"
          loading={loading}
          columns={jobColumns}
          dataSource={jobs}
          scroll={{ x: 1150 }}
          pagination={{ current: page, pageSize, total, showSizeChanger: true, onChange: (nextPage, nextPageSize) => { setPage(nextPage); setPageSize(nextPageSize); } }}
        />
      </Card>

      <Card
        title="质量结果与趋势"
        style={{ marginTop: 16 }}
        extra={
          <Space wrap>
            <Select
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="按任务筛选"
              style={{ width: 240 }}
              value={resultJobId}
              options={allJobs.map((job) => ({ value: job.id, label: `${job.jobName}（${job.jobCode}）` }))}
              onChange={(value) => { setResultJobId(value); setResultPage(1); }}
            />
            <Button icon={<ReloadOutlined />} onClick={refreshResults} />
          </Space>
        }
      >
        {trendData.length > 1 && (
          <div style={{ marginBottom: 20 }}>
            <Line data={trendData} xField="time" yField="score" height={220} autoFit point={{ size: 4 }} axis={{ y: { min: 0, max: 100 } }} tooltip={{ items: [{ field: 'score', name: '质量分' }] }} />
          </div>
        )}
        <Table<QualityResult>
          rowKey="id"
          loading={resultLoading}
          columns={resultColumns}
          dataSource={results}
          scroll={{ x: 1000 }}
          pagination={{ current: resultPage, pageSize: resultPageSize, total: resultTotal, showSizeChanger: true, onChange: (nextPage, nextPageSize) => { setResultPage(nextPage); setResultPageSize(nextPageSize); } }}
        />
      </Card>

      <Modal open={jobModalOpen} title={editingJob ? '编辑质量任务' : '新建质量任务'} onCancel={() => setJobModalOpen(false)} onOk={submitJob} destroyOnHidden width={580}>
        <Form form={jobForm} layout="vertical">
          <Form.Item name="jobCode" label="任务编码" rules={[{ required: true, pattern: /^[a-z][a-z0-9_]{1,63}$/, message: '小写字母开头，仅含小写字母、数字、下划线' }]}>
            <Input placeholder="quality_server_01" disabled={Boolean(editingJob)} />
          </Form.Item>
          <Form.Item name="jobName" label="任务名称" rules={[{ required: true }]}><Input placeholder="服务器资产质量校验" /></Form.Item>
          <Form.Item name="entityCode" label="目标实体" rules={[{ required: true }]}>
            <Select options={PROCESSING_ENTITY_OPTIONS} onChange={() => jobForm.setFieldValue('ruleIds', [])} />
          </Form.Item>
          <Form.Item
            name="ruleIds"
            label="引用的业务规则"
            rules={[{ required: true, type: 'array', min: 1, message: '至少选择一条业务规则' }]}
            extra="仅显示启用且适用于目标实体的规则；通用 device 规则可用于服务器和网络设备。"
          >
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              placeholder="选择完整性、唯一性或一致性规则"
              options={availableRules.map((rule) => ({
                value: rule.id,
                label: `${rule.ruleName}｜${RULE_TYPE_LABELS[rule.ruleType] || rule.ruleType}｜${rule.targetEntity}｜权重 ${rule.weight}`,
              }))}
              notFoundContent="没有适用规则，请先前往业务规则库创建"
            />
          </Form.Item>
          <Form.Item name="status" label="调度状态" extra="启用且间隔大于 0 时由调度器自动执行">
            <Select options={[{ label: '停用', value: 0 }, { label: '启用', value: 1 }]} />
          </Form.Item>
          <Form.Item name="intervalMin" label="调度间隔（分钟，0=仅手动）"><InputNumber min={0} style={{ width: '100%' }} /></Form.Item>
        </Form>
      </Modal>

      <Drawer title={detail ? `校验明细 · ${detail.jobName || detail.batchId}` : '校验明细'} open={Boolean(detail)} onClose={() => setDetail(null)} width={1200} loading={detailLoading}>
        {detail && (
          <>
            <Row gutter={16} style={{ marginBottom: 16 }}>
              <Col span={4}><Statistic title="质量分" value={detail.score} precision={2} /></Col>
              <Col span={4}><Statistic title="资产" value={detail.totalCount} /></Col>
              <Col span={4}><Statistic title="通过" value={detail.passCount} /></Col>
              <Col span={4}><Statistic title="失败" value={detail.failCount} /></Col>
              <Col span={8}><Statistic title="批次" value={detail.batchId} valueStyle={{ fontSize: 16 }} /></Col>
            </Row>
            <Tabs
              items={[
                {
                  key: 'issues',
                  label: `问题清单 (${detail.issues?.length || 0})`,
                  children: <Table<QualityIssue> rowKey={(row) => `${row.assetId}-${row.ruleId}-${row.field}`} columns={issueColumns} dataSource={detail.issues || []} scroll={{ x: 1200 }} pagination={{ pageSize: 20 }} size="small" />,
                },
                {
                  key: 'rules',
                  label: `规则得分 (${detail.ruleResults?.length || 0})`,
                  children: (
                    <Table
                      rowKey="ruleId"
                      dataSource={detail.ruleResults || []}
                      pagination={false}
                      columns={[
                        { title: '规则编码', dataIndex: 'ruleCode', width: 170 },
                        { title: '规则名称', dataIndex: 'ruleName' },
                        { title: '维度', dataIndex: 'ruleType', width: 120, render: (value: string) => RULE_TYPE_LABELS[value] || value },
                        { title: '权重', dataIndex: 'weight', width: 80 },
                        { title: '通过/失败', key: 'count', width: 120, render: (_: unknown, row) => `${row.pass}/${row.fail}` },
                        { title: '规则得分', dataIndex: 'score', width: 110, render: (value: number) => Number(value).toFixed(2) },
                        { title: '状态', dataIndex: 'skipped', width: 90, render: (value: boolean) => value ? <Tag>无数据</Tag> : <Tag color="green">已校验</Tag> },
                      ]}
                    />
                  ),
                },
              ]}
            />
          </>
        )}
      </Drawer>
    </PageContainer>
  );
};

export default ProcessingQuality;
