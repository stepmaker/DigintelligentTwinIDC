import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { Activity, FileText, Gauge, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  acknowledgeAnomaly,
  aggregateAlerts,
  computeBaselines,
  getAnomalies,
  getBaselines,
  getLogs,
  getLogTemplates,
  getPerceptionRuns,
  getPerceptionSummary,
  getRollout,
  ingestLogs,
  scanAnomalies,
  updateRollout,
  type AiAnomaly,
  type AiBaseline,
  type LogEvent,
  type LogTemplate,
  type PerceptionRun,
  type PerceptionSummary,
  type RolloutEntry,
} from '@/services/ops/perception';

const severityColor: Record<string, string> = { critical: 'red', major: 'orange', warning: 'gold', info: 'blue' };
const levelColor: Record<string, string> = { critical: 'red', major: 'orange', warning: 'gold', info: 'default' };
const statusLabels: Record<string, string> = { open: '待处理', acknowledged: '已确认', recovered: '已恢复', closed: '已关闭' };
const modeLabels: Record<string, string> = { off: '关闭（回退规则）', shadow: '影子模式', on: '启用（生成告警）' };

const PerceptionPage: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [summary, setSummary] = useState<PerceptionSummary | null>(null);
  const [anomalies, setAnomalies] = useState<AiAnomaly[]>([]);
  const [baselines, setBaselines] = useState<AiBaseline[]>([]);
  const [logs, setLogs] = useState<LogEvent[]>([]);
  const [templates, setTemplates] = useState<LogTemplate[]>([]);
  const [rollout, setRollout] = useState<RolloutEntry[]>([]);
  const [runs, setRuns] = useState<Array<PerceptionRun & { id: number }>>([]);
  const [activeOnly, setActiveOnly] = useState(true);
  const [severity, setSeverity] = useState<string>();
  const [baselineFilter, setBaselineFilter] = useState<{ assetId?: string; metricCode?: string }>({});
  const [logKeyword, setLogKeyword] = useState('');
  const [ingestOpen, setIngestOpen] = useState(false);
  const [baselineOpen, setBaselineOpen] = useState(false);
  const [rollingOpen, setRollingOpen] = useState(false);
  const [ingestForm] = Form.useForm();
  const [baselineForm] = Form.useForm();
  const [rollingForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [summaryResult, anomalyResult, baselineResult, logResult, templateResult, rolloutResult, runResult] = await Promise.all([
        getPerceptionSummary(),
        getAnomalies({ pageSize: 100, active: activeOnly ? '1' : undefined, severity }),
        getBaselines({ pageSize: 100, ...baselineFilter }),
        getLogs({ pageSize: 50, keyword: logKeyword || undefined }),
        getLogTemplates({ pageSize: 50 }),
        getRollout(),
        getPerceptionRuns(),
      ]);
      setSummary(summaryResult);
      setAnomalies(anomalyResult.list);
      setBaselines(baselineResult.list);
      setLogs(logResult.list);
      setTemplates(templateResult.list);
      setRollout(rolloutResult.list);
      setRuns(runResult.list);
    } catch (error) {
      message.error((error as Error).message || '感知数据加载失败');
    } finally {
      setLoading(false);
    }
  }, [activeOnly, severity, baselineFilter, logKeyword]);

  useEffect(() => { load(); }, [load]);

  const action = async (task: () => Promise<unknown>, successText: string) => {
    setSubmitting(true);
    try {
      await task();
      message.success(successText);
      await load();
    } catch (error) {
      message.error((error as Error).message || '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const submitIngest = async () => {
    const values = await ingestForm.validateFields();
    const lines = String(values.lines || '').split('\n').map((line: string) => line.trim()).filter(Boolean);
    if (lines.length === 0) {
      message.warning('请至少输入一行日志');
      return;
    }
    setSubmitting(true);
    try {
      const result = await ingestLogs({ lines, sourceType: values.sourceType });
      message.success(`接收 ${result.received} 行，新增 ${result.inserted} 条，重复抑制 ${result.duplicated} 条`);
      setIngestOpen(false);
      await load();
    } catch (error) {
      message.error((error as Error).message || '日志接入失败');
    } finally {
      setSubmitting(false);
    }
  };

  const submitBaseline = async () => {
    const values = await baselineForm.validateFields();
    setSubmitting(true);
    try {
      const result = await computeBaselines(values);
      message.success(`计算 ${result.series} 条序列、${result.buckets} 个基线桶，耗时 ${result.costMs}ms`);
      setBaselineOpen(false);
      await load();
    } catch (error) {
      message.error((error as Error).message || '基线计算失败');
    } finally {
      setSubmitting(false);
    }
  };

  const submitRolling = async () => {
    const values = await rollingForm.validateFields();
    await action(
      () => updateRollout(values),
      `已更新灰度：${values.scopeType === 'global' ? '全局' : values.scopeValue} → ${modeLabels[values.mode]}`,
    );
    setRollingOpen(false);
  };

  const globalMode = summary?.rollout.global.mode || 'off';

  return (
    <PageContainer
      header={{ title: '智能感知', subTitle: 'I1：动态基线、异常检测、告警聚合与日志接入' }}
      extra={[
        <Button key="scan" type="primary" icon={<Play size={14} />} loading={submitting} onClick={() => action(scanAnomalies, '异常扫描完成')}>立即扫描</Button>,
        <Button key="refresh" icon={<RefreshCw size={14} />} onClick={load}>刷新</Button>,
      ]}
    >
      <Alert
        type={globalMode === 'off' ? 'info' : summary?.detection.withinSla ? 'success' : 'warning'}
        showIcon
        style={{ marginBottom: 16 }}
        message={`灰度：${modeLabels[globalMode] || globalMode} · 检测时延 SLA ${summary?.detection.slaMs ? summary.detection.slaMs / 1000 : 60}s`}
        description={<Space wrap size={8}>
          <Tag color="red">活跃异常 {summary?.anomalies.active ?? 0}</Tag>
          <Tag color="orange">紧急 {summary?.anomalies.critical ?? 0}</Tag>
          <Tag color="blue">基线 {summary?.baselines ?? 0}</Tag>
          <Tag color="cyan">24h 日志 {summary?.logEvents24h ?? 0}</Tag>
          <Tag color={summary?.detection.withinSla ? 'green' : 'red'}>最大检测时延 {summary?.detection.maxLatencyMs ?? 0}ms</Tag>
        </Space>}
      />

      <Card>
        <Tabs
          items={[
            {
              key: 'anomalies',
              label: <Space><Activity size={14} />异常检测（{anomalies.length}）</Space>,
              children: <>
                <Space wrap style={{ marginBottom: 16 }}>
                  <span>仅活跃</span>
                  <Switch checked={activeOnly} onChange={setActiveOnly} />
                  <Select allowClear placeholder="严重级别" style={{ width: 140 }} value={severity} onChange={setSeverity} options={Object.keys(severityColor).map((value) => ({ value, label: value }))} />
                  <Button loading={submitting} onClick={() => action(() => aggregateAlerts(), '告警聚合完成')}>拓扑聚合并静默</Button>
                </Space>
                <Table
                  rowKey="id"
                  loading={loading}
                  dataSource={anomalies}
                  pagination={{ pageSize: 20 }}
                  columns={[
                    { title: '异常', key: 'no', width: 200, render: (_: unknown, record) => <div><Typography.Text strong>{record.anomalyNo}</Typography.Text><div style={{ fontSize: 12, color: 'rgba(0,0,0,.45)' }}>{record.metricCode}</div></div> },
                    { title: '资产', key: 'asset', width: 150, render: (_: unknown, record) => <div>{record.assetName || record.assetId}<div style={{ fontSize: 12, color: 'rgba(0,0,0,.45)' }}>{record.datacenterCode || '-'}</div></div> },
                    { title: '级别', dataIndex: 'severity', width: 90, render: (value: string) => <Tag color={severityColor[value]}>{value}</Tag> },
                    { title: '观测 / 基线', key: 'value', width: 180, render: (_: unknown, record) => <div>{record.observedValue}<div style={{ fontSize: 12, color: 'rgba(0,0,0,.45)' }}>基线 {record.baselineValue ?? '-'} · [{record.lower ?? '-'}, {record.upper ?? '-'}]</div></div> },
                    { title: '偏离', key: 'dev', width: 130, render: (_: unknown, record) => <div>z={record.zScore ?? '-'}<div style={{ fontSize: 12, color: 'rgba(0,0,0,.45)' }}>{record.deviationRatio === null ? '-' : `${(record.deviationRatio * 100).toFixed(1)}%`}</div></div> },
                    { title: '持续', dataIndex: 'durationSec', width: 80, render: (value: number) => `${value}s` },
                    { title: '置信度', dataIndex: 'confidence', width: 80 },
                    { title: '时延', dataIndex: 'detectLatencyMs', width: 90, render: (value: number) => <span style={{ color: value > 60000 ? '#cf1322' : undefined }}>{value}ms</span> },
                    { title: '状态', key: 'status', width: 150, render: (_: unknown, record) => <Space direction="vertical" size={2}><Tag>{statusLabels[record.status] || record.status}</Tag><Tag color={record.runMode === 'on' ? 'green' : 'default'}>{record.runMode}</Tag></Space> },
                    { title: '操作', key: 'action', width: 100, render: (_: unknown, record) => record.status === 'open' || record.status === 'acknowledged' ? <Button type="link" size="small" onClick={() => action(() => acknowledgeAnomaly(record.id), '异常已确认')}>确认</Button> : '-' },
                  ]}
                />
              </>,
            },
            {
              key: 'baselines',
              label: <Space><Gauge size={14} />动态基线（{baselines.length}）</Space>,
              children: <>
                <Space wrap style={{ marginBottom: 16 }}>
                  <Input allowClear placeholder="资产 ID" style={{ width: 180 }} onPressEnter={(event) => setBaselineFilter((prev) => ({ ...prev, assetId: event.currentTarget.value }))} />
                  <Input allowClear placeholder="指标编码" style={{ width: 180 }} onPressEnter={(event) => setBaselineFilter((prev) => ({ ...prev, metricCode: event.currentTarget.value }))} />
                  <Button onClick={() => setBaselineFilter({})}>重置</Button>
                  <Button type="primary" onClick={() => { baselineForm.resetFields(); baselineForm.setFieldsValue({ days: 30, granularity: 'hour' }); setBaselineOpen(true); }}>计算基线</Button>
                </Space>
                <Table
                  rowKey="id"
                  loading={loading}
                  dataSource={baselines}
                  pagination={{ pageSize: 20 }}
                  columns={[
                    { title: '资产 / 指标', key: 'series', width: 220, render: (_: unknown, record) => <div><div>{record.assetId}</div><div style={{ fontSize: 12, color: 'rgba(0,0,0,.45)' }}>{record.metricCode}</div></div> },
                    { title: '桶', dataIndex: 'bucketKey', width: 110 },
                    { title: '中位数', dataIndex: 'median', width: 100 },
                    { title: 'EWMA', dataIndex: 'ewma', width: 100, render: (value: number | null) => value ?? '-' },
                    { title: '3σ 区间', key: 'bound', width: 160, render: (_: unknown, record) => `${record.lower ?? '-'} ~ ${record.upper ?? '-'}` },
                    { title: '标准差', dataIndex: 'std', width: 90, render: (value: number | null) => value ?? '-' },
                    { title: '样本', dataIndex: 'sampleCount', width: 80 },
                    { title: '置信度', dataIndex: 'confidence', width: 80 },
                    { title: '计算时间', dataIndex: 'computedAt', width: 170 },
                  ]}
                />
              </>,
            },
            {
              key: 'logs',
              label: <Space><FileText size={14} />日志接入</Space>,
              children: <>
                <Space wrap style={{ marginBottom: 16 }}>
                  <Input.Search allowClear placeholder="消息或关键字" style={{ width: 260 }} onSearch={setLogKeyword} />
                  <Button type="primary" onClick={() => { ingestForm.resetFields(); ingestForm.setFieldsValue({ sourceType: 'manual' }); setIngestOpen(true); }}>接入日志</Button>
                </Space>
                <Tabs
                  size="small"
                  items={[
                    {
                      key: 'events',
                      label: `日志事件（${logs.length}）`,
                      children: <Table
                        rowKey="id"
                        size="small"
                        loading={loading}
                        dataSource={logs}
                        pagination={{ pageSize: 10 }}
                        columns={[
                          { title: '时间', dataIndex: 'eventTime', width: 170 },
                          { title: '级别', dataIndex: 'level', width: 90, render: (value: string) => <Tag color={levelColor[value]}>{value}</Tag> },
                          { title: '资产', dataIndex: 'assetId', width: 140, render: (value?: string) => value || '-' },
                          { title: '主机', dataIndex: 'host', width: 130, render: (value?: string) => value || '-' },
                          { title: '关键字', dataIndex: 'keyword', width: 110, render: (value?: string) => value || '-' },
                          { title: '消息', dataIndex: 'message', ellipsis: true },
                        ]}
                      />,
                    },
                    {
                      key: 'templates',
                      label: `模板归并（${templates.length}）`,
                      children: <Table
                        rowKey="id"
                        size="small"
                        loading={loading}
                        dataSource={templates}
                        pagination={{ pageSize: 10 }}
                        columns={[
                          { title: '模板', dataIndex: 'template', ellipsis: true },
                          { title: '级别', dataIndex: 'level', width: 90, render: (value: string) => <Tag color={levelColor[value]}>{value}</Tag> },
                          { title: '关键字', dataIndex: 'keyword', width: 110, render: (value?: string) => value || '-' },
                          { title: '命中次数', dataIndex: 'matchCount', width: 100 },
                          { title: '最近出现', dataIndex: 'lastTime', width: 170 },
                        ]}
                      />,
                    },
                  ]}
                />
              </>,
            },
            {
              key: 'rollout',
              label: <Space><ShieldCheck size={14} />灰度与回退</Space>,
              children: <>
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 16 }}
                  message="off 即一键回退：不读基线、不产出异常、不聚合，仅保留规则基线主链路。"
                  description={<Space wrap>
                    {['off', 'shadow', 'on'].map((mode) => <Button key={mode} type={globalMode === mode ? 'primary' : 'default'} onClick={() => action(() => updateRollout({ scopeType: 'global', mode, minConfidence: summary?.rollout.global.minConfidence ?? 0.6 }), `全局已切换为 ${modeLabels[mode]}`)}>{modeLabels[mode]}</Button>)}
                  </Space>}
                />
                <Row gutter={16}>
                  <Col span={14}>
                    <Card size="small" title="灰度范围" extra={<Button size="small" onClick={() => { rollingForm.resetFields(); rollingForm.setFieldsValue({ scopeType: 'datacenter', mode: 'shadow', minConfidence: 0.6 }); setRollingOpen(true); }}>按机房设置</Button>}>
                      <Table
                        rowKey={(record) => `${record.scopeType}-${record.scopeValue}`}
                        size="small"
                        dataSource={rollout}
                        pagination={false}
                        columns={[
                          { title: '范围', key: 'scope', render: (_: unknown, record) => record.scopeType === 'global' ? '全局' : `机房 ${record.scopeValue}` },
                          { title: '模式', dataIndex: 'mode', width: 170, render: (value: string) => <Tag color={value === 'on' ? 'green' : value === 'off' ? 'default' : 'blue'}>{modeLabels[value] || value}</Tag> },
                          { title: '最低置信度', dataIndex: 'minConfidence', width: 110 },
                          { title: '更新人', dataIndex: 'updateBy', width: 110 },
                        ]}
                      />
                    </Card>
                  </Col>
                  <Col span={10}>
                    <Card size="small" title="最近运行">
                      <Table
                        rowKey="id"
                        size="small"
                        dataSource={runs.slice(0, 8)}
                        pagination={false}
                        columns={[
                          { title: '类型', dataIndex: 'runType', width: 80 },
                          { title: '扫描', dataIndex: 'scanned', width: 60 },
                          { title: '产出', dataIndex: 'produced', width: 60 },
                          { title: '静默', dataIndex: 'suppressed', width: 60 },
                          { title: '耗时(ms)', dataIndex: 'costMs', width: 80 },
                        ]}
                      />
                    </Card>
                  </Col>
                </Row>
              </>,
            },
          ]}
        />
      </Card>

      <Modal title="计算动态基线" open={baselineOpen} onCancel={() => setBaselineOpen(false)} onOk={submitBaseline} confirmLoading={submitting} destroyOnHidden>
        <Form form={baselineForm} layout="vertical">
          <Form.Item name="assetId" label="资产 ID" tooltip="资产与指标至少填一个，避免全量扫描"><Input placeholder="如 server-01" /></Form.Item>
          <Form.Item name="metricCode" label="指标编码"><Input placeholder="如 cpu_usage" /></Form.Item>
          <Space size={12}>
            <Form.Item name="days" label="回溯天数" rules={[{ required: true }]}><InputNumber min={1} max={90} /></Form.Item>
            <Form.Item name="granularity" label="分桶粒度" rules={[{ required: true }]}><Select style={{ width: 140 }} options={[{ value: 'hour', label: '星期+小时' }, { value: 'day', label: '星期' }, { value: 'all', label: '全时段' }]} /></Form.Item>
          </Space>
        </Form>
      </Modal>

      <Modal title="接入日志" open={ingestOpen} onCancel={() => setIngestOpen(false)} onOk={submitIngest} confirmLoading={submitting} width={720} destroyOnHidden>
        <Alert type="info" showIcon style={{ marginBottom: 16 }} message="单批最多 500 行；相同日志在去重窗口内只保留一条。syslog 支持 RFC3164 前缀。" />
        <Form form={ingestForm} layout="vertical">
          <Form.Item name="sourceType" label="来源" rules={[{ required: true }]}><Select options={[{ value: 'manual', label: '手工粘贴' }, { value: 'syslog', label: 'Syslog' }, { value: 'file', label: '文件日志' }]} style={{ width: 180 }} /></Form.Item>
          <Form.Item name="lines" label="日志内容（每行一条）" rules={[{ required: true }]}><Input.TextArea rows={12} /><Typography.Text type="secondary">示例：Nov 26 10:00:01 srv-01 kernel[1]: Link down detected on eth0</Typography.Text></Form.Item>
        </Form>
      </Modal>

      <Modal title="设置灰度范围" open={rollingOpen} onCancel={() => setRollingOpen(false)} onOk={submitRolling} confirmLoading={submitting} destroyOnHidden>
        <Form form={rollingForm} layout="vertical">
          <Form.Item name="scopeType" label="范围" rules={[{ required: true }]}><Select options={[{ value: 'global', label: '全局' }, { value: 'datacenter', label: '按机房' }]} /></Form.Item>
          <Form.Item shouldUpdate noStyle>{({ getFieldValue }) => getFieldValue('scopeType') === 'datacenter' ? <Form.Item name="scopeValue" label="机房编码" rules={[{ required: true }]}><Input /></Form.Item> : null}</Form.Item>
          <Form.Item name="mode" label="模式" rules={[{ required: true }]}><Select options={Object.entries(modeLabels).map(([value, label]) => ({ value, label }))} /></Form.Item>
          <Form.Item name="minConfidence" label="最低置信度" rules={[{ required: true }]}><InputNumber min={0} max={1} step={0.05} /></Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default PerceptionPage;
