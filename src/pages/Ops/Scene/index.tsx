import { PageContainer } from '@ant-design/pro-components';
import { Alert, Button, Card, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, Tabs, Tag, Typography, message } from 'antd';
import { Database, Play, Plus, RefreshCw, Snowflake } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { freezeEffectMetric, getEffectMetrics, replayEffectMetric, saveEffectBaseline, type EffectMetric } from '@/services/ops/effect';
import {
  createSceneDataset,
  freezeSceneDataset,
  getSceneDatasets,
  getSceneFeatures,
  getSceneReadiness,
  getScenes,
  importDatasetSamples,
  updateScene,
  type DatasetSampleInput,
  type OpsFeature,
  type OpsScene,
  type ReadinessCheck,
  type SceneDataset,
} from '@/services/ops/scene';

const sceneStatus: Record<string, string> = { planning: '规划中', building: '建设中', running: '运行中', paused: '已暂停', closed: '已关闭' };
const categoryLabels: Record<string, string> = { perception: '感知', description: '描述', analysis: '分析', decision: '决策', execute: '执行' };
const datasetStatus: Record<string, string> = { draft: '草稿', ready: '待冻结', frozen: '已冻结', archived: '已归档' };
const sourceLabels: Record<string, string> = { history: '历史数据', import: '外部导入', synthetic: '合成测试' };
const featureTypeLabels: Record<string, string> = { metric: '指标', time: '时段', business: '业务', topology: '拓扑', alarm: '告警', label: '标签' };
/** 就绪检查编码 → 中文名称（编码保持不变，仅用于展示） */
const readinessLabels: Record<string, string> = {
  'I0-SCENE': '场景清单',
  'I0-DATASET': '评估集',
  'I0-FEATURE': '特征标签',
  'I0-MODEL': '模型登记',
  'I0-KNOWLEDGE': '运维知识',
  'I0-METRIC': '效果指标',
  'I0-BASELINE': '效果基线',
};
const readinessLabel = (code: string) => readinessLabels[code] || code.replace(/^I0-/, '');

const ScenePage: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [scenes, setScenes] = useState<OpsScene[]>([]);
  const [features, setFeatures] = useState<OpsFeature[]>([]);
  const [datasets, setDatasets] = useState<SceneDataset[]>([]);
  const [metrics, setMetrics] = useState<EffectMetric[]>([]);
  const [checks, setChecks] = useState<ReadinessCheck[]>([]);
  const [readinessPassed, setReadinessPassed] = useState(false);
  const [sceneTarget, setSceneTarget] = useState<OpsScene | null>(null);
  const [datasetOpen, setDatasetOpen] = useState(false);
  const [sampleTarget, setSampleTarget] = useState<SceneDataset | null>(null);
  const [baselineTarget, setBaselineTarget] = useState<EffectMetric | null>(null);
  const [sceneForm] = Form.useForm();
  const [datasetForm] = Form.useForm();
  const [sampleForm] = Form.useForm();
  const [baselineForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [sceneResult, featureResult, datasetResult, metricResult, readiness] = await Promise.all([
        getScenes({ pageSize: 200 }),
        getSceneFeatures(),
        getSceneDatasets({ pageSize: 200 }),
        getEffectMetrics({ pageSize: 50 }),
        getSceneReadiness(),
      ]);
      setScenes(sceneResult.list);
      setFeatures(featureResult.list);
      setDatasets(datasetResult.list);
      setMetrics(metricResult.list);
      setChecks(readiness.checks);
      setReadinessPassed(readiness.passed);
    } catch (error) {
      message.error((error as Error).message || '数据加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const runAction = async (action: () => Promise<unknown>, successText: string) => {
    try {
      await action();
      message.success(successText);
      await load();
    } catch (error) {
      message.error((error as Error).message || '操作失败');
    }
  };

  const saveScene = async () => {
    const values = await sceneForm.validateFields();
    if (!sceneTarget) return;
    setSubmitting(true);
    try {
      await updateScene(sceneTarget.id, values);
      message.success('场景已更新，优先级按冻结公式重算');
      setSceneTarget(null);
      await load();
    } catch (error) {
      message.error((error as Error).message || '场景保存失败');
    } finally { setSubmitting(false); }
  };

  const createDataset = async () => {
    const values = await datasetForm.validateFields();
    setSubmitting(true);
    try {
      await createSceneDataset(values);
      message.success('评估集版本已创建，请导入样本后冻结');
      setDatasetOpen(false);
      await load();
    } catch (error) {
      message.error((error as Error).message || '评估集创建失败');
    } finally { setSubmitting(false); }
  };

  const importSamples = async () => {
    if (!sampleTarget) return;
    const values = await sampleForm.validateFields();
    let samples: DatasetSampleInput[];
    try {
      const parsed = JSON.parse(values.samples);
      if (!Array.isArray(parsed)) throw new Error('根节点必须是数组');
      samples = parsed;
    } catch (error) {
      message.error(`样本 JSON 无法解析：${(error as Error).message}`);
      return;
    }
    setSubmitting(true);
    try {
      const result = await importDatasetSamples(sampleTarget.id, samples);
      message.success(`新增 ${result.inserted} 条，累计 ${result.sampleCount} 条（正 ${result.positiveCount} / 负 ${result.negativeCount}）`);
      setSampleTarget(null);
      await load();
    } catch (error) {
      message.error((error as Error).message || '样本导入失败');
    } finally { setSubmitting(false); }
  };

  const openBaseline = (metric: EffectMetric) => {
    baselineForm.resetFields();
    baselineForm.setFieldsValue({
      windowStart: metric.baselineWindowStart,
      windowEnd: metric.baselineWindowEnd,
      sourceEvidence: metric.sourceEvidence,
      input: JSON.stringify(metric.baselineInput || {}, null, 2),
    });
    setBaselineTarget(metric);
  };

  const saveBaseline = async () => {
    if (!baselineTarget) return;
    const values = await baselineForm.validateFields();
    let input: Record<string, unknown>;
    try {
      input = JSON.parse(values.input);
      if (!input || Array.isArray(input) || typeof input !== 'object') throw new Error('必须是 JSON 对象');
    } catch (error) {
      message.error(`指标输入 JSON 无法解析：${(error as Error).message}`);
      return;
    }
    setSubmitting(true);
    try {
      const result = await saveEffectBaseline(baselineTarget.id, { windowStart: values.windowStart, windowEnd: values.windowEnd, input, sourceEvidence: values.sourceEvidence });
      message.success(`基线已计算：${result.baselineValue}，样本数 ${result.sampleCount}`);
      setBaselineTarget(null);
      await load();
    } catch (error) {
      message.error((error as Error).message || '基线保存失败');
    } finally { setSubmitting(false); }
  };

  const replay = async (metric: EffectMetric) => {
    try {
      const result = await replayEffectMetric(metric.id);
      const content = <div><p>冻结值：{result.expected}</p><p>重放值：{result.actual}</p><Typography.Text copyable style={{ fontSize: 12 }}>{result.checksum}</Typography.Text></div>;
      if (result.matched) Modal.success({ title: `${metric.metricCode} 重放一致`, content });
      else Modal.warning({ title: `${metric.metricCode} 重放不一致`, content });
    } catch (error) { message.error((error as Error).message || '重放失败'); }
  };

  const sceneOptions = scenes.map((scene) => ({ value: scene.sceneCode, label: `${scene.sceneCode} ${scene.sceneName}` }));

  return (
    <PageContainer
      header={{ title: '智能场景与数据准备', subTitle: '场景清单、评估集、特征标签与效果基线' }}
      extra={[<Button key="refresh" icon={<RefreshCw size={14} />} onClick={load}>重新检查</Button>]}
    >
      <Alert
        type={readinessPassed ? 'success' : 'warning'}
        showIcon
        message={readinessPassed ? '业务数据准入检查已全部通过' : '基础功能已就绪，业务数据准入检查尚未全部通过'}
        style={{ marginBottom: 16 }}
        description={<Space size={8} wrap>{checks.map((check) => <Tag key={check.code} color={check.passed ? 'success' : 'warning'}>{readinessLabel(check.code)}：{check.actual}/{check.required} · {check.label}</Tag>)}</Space>}
      />
      <Card>
        <Tabs items={[
          {
            key: 'scenes', label: `场景清单（${scenes.length}）`, children: <Table rowKey="id" loading={loading} dataSource={scenes} pagination={{ pageSize: 10 }} columns={[
              { title: '优先级', dataIndex: 'priorityScore', width: 90, sorter: (a, b) => a.priorityScore - b.priorityScore, defaultSortOrder: 'descend' },
              { title: '场景', key: 'scene', render: (_: unknown, record) => <div><Space><Typography.Text strong>{record.sceneCode}</Typography.Text><Tag>{categoryLabels[record.category] || record.category}</Tag></Space><div>{record.sceneName}</div></div> },
              { title: '自治/闭环等级', key: 'level', width: 130, render: (_: unknown, record) => <Space direction="vertical" size={2}><span>{record.currentAutonomy} → {record.targetAutonomy}</span><span>{record.currentClosedLoop} → {record.targetClosedLoop}</span></Space> },
              { title: '价值/可行性/风险', key: 'scores', width: 150, render: (_: unknown, record) => `${record.valueScore} / ${record.feasibilityScore} / ${record.riskScore}` },
              { title: '三类责任人', key: 'owners', render: (_: unknown, record) => <div style={{ fontSize: 12 }}>场景：{record.ownerName}<br />数据：{record.dataOwner}<br />模型：{record.modelOwner}</div> },
              { title: '状态', dataIndex: 'status', width: 90, render: (value: string) => <Tag>{sceneStatus[value] || value}</Tag> },
              { title: '操作', key: 'action', width: 80, render: (_: unknown, record) => <Button type="link" size="small" onClick={() => { sceneForm.resetFields(); sceneForm.setFieldsValue(record); setSceneTarget(record); }}>编辑</Button> },
            ]} />,
          },
          {
            key: 'datasets', label: <Space><Database size={14} />评估集（{datasets.length}）</Space>, children: <>
              <Button type="primary" icon={<Plus size={14} />} style={{ marginBottom: 16 }} onClick={() => { datasetForm.resetFields(); datasetForm.setFieldsValue({ version: 1, requiredPositive: 30, requiredNegative: 100, sourceType: 'history', confidence: 1 }); setDatasetOpen(true); }}>创建评估集</Button>
              <Table rowKey="id" loading={loading} dataSource={datasets} pagination={{ pageSize: 20 }} columns={[
                { title: '评估集', key: 'dataset', render: (_: unknown, record) => <div><Typography.Text strong>{record.datasetCode} v{record.version}</Typography.Text><div>{record.datasetName}</div></div> },
                { title: '场景', dataIndex: 'sceneCode', width: 80 },
                { title: '窗口', key: 'window', width: 195, render: (_: unknown, record) => <div style={{ fontSize: 12 }}>{record.windowStart || '待导入'}<br />{record.windowEnd || '-'}</div> },
                { title: '正/负样本', key: 'samples', width: 130, render: (_: unknown, record) => <span style={{ color: record.positiveCount >= record.requiredPositive && record.negativeCount >= record.requiredNegative ? '#389e0d' : '#d46b08' }}>{record.positiveCount}/{record.requiredPositive} · {record.negativeCount}/{record.requiredNegative}</span> },
                { title: '来源/置信度', key: 'source', width: 130, render: (_: unknown, record) => <span>{sourceLabels[record.sourceType]}<br />{record.confidence}</span> },
                { title: '状态', dataIndex: 'status', width: 90, render: (value: string) => <Tag color={value === 'frozen' ? 'green' : 'default'}>{datasetStatus[value] || value}</Tag> },
                { title: '校验和', dataIndex: 'checksum', width: 110, render: (value?: string) => value ? <Typography.Text copyable={{ text: value }}>{`${value.slice(0, 8)}…`}</Typography.Text> : '-' },
                { title: '操作', key: 'action', width: 160, render: (_: unknown, record) => <Space><Button type="link" size="small" disabled={!['draft', 'ready'].includes(record.status)} onClick={() => { sampleForm.resetFields(); setSampleTarget(record); }}>导入样本</Button><Popconfirm title="冻结后样本不可修改，确认继续？" onConfirm={() => runAction(() => freezeSceneDataset(record.id), '评估集已冻结')}><Button type="link" size="small" disabled={record.status === 'frozen' || record.status === 'archived'}>冻结</Button></Popconfirm></Space> },
              ]} />
            </>,
          },
          {
            key: 'features', label: `特征与标签（${features.length}）`, children: <Table rowKey="id" loading={loading} dataSource={features} pagination={{ pageSize: 20 }} columns={[
              { title: '编码', dataIndex: 'featureCode', width: 220 }, { title: '名称', dataIndex: 'featureName', width: 180 }, { title: '场景', dataIndex: 'sceneCode', width: 80 }, { title: '类型', dataIndex: 'featureType', width: 90, render: (value: string) => <Tag color={value === 'label' ? 'purple' : 'blue'}>{featureTypeLabels[value] || value}</Tag> }, { title: '窗口', dataIndex: 'windowSec', width: 100, render: (value: number) => value ? `${value}s` : '标注项' }, { title: '版本', dataIndex: 'version', width: 70, render: (value: number) => `v${value}` }, { title: '计算/标注口径', dataIndex: 'calcNormal', ellipsis: true },
            ]} />,
          },
          {
            key: 'metrics', label: '效果基线（M-01～M-12）', children: <Table rowKey="id" loading={loading} dataSource={metrics} pagination={false} columns={[
              { title: '指标', key: 'metric', width: 210, render: (_: unknown, record) => <div><Typography.Text strong>{record.metricCode}</Typography.Text><div>{record.metricName}</div></div> },
              { title: '场景', dataIndex: 'sceneCode', width: 75, render: (value?: string) => value || '平台' },
              { title: '冻结公式', dataIndex: 'formula', ellipsis: true },
              { title: '目标', dataIndex: 'target', width: 170 },
              { title: '基线值', dataIndex: 'baselineValue', width: 100, render: (value?: number | null) => value ?? '-' },
              { title: '状态', dataIndex: 'status', width: 80, render: (value: string) => <Tag color={value === 'frozen' ? 'green' : 'default'}>{value === 'frozen' ? '已冻结' : '草稿'}</Tag> },
              { title: '操作', key: 'action', width: 190, render: (_: unknown, record) => <Space><Button type="link" size="small" disabled={record.status === 'frozen'} onClick={() => openBaseline(record)}>录入基线</Button><Button type="link" size="small" icon={<Snowflake size={12} />} disabled={record.status === 'frozen' || record.baselineValue === null} onClick={() => runAction(() => freezeEffectMetric(record.id), '基线已冻结')}>冻结</Button><Button type="link" size="small" icon={<Play size={12} />} disabled={record.status !== 'frozen'} onClick={() => replay(record)}>重放</Button></Space> },
            ]} />,
          },
        ]} />
      </Card>

      <Modal title={`编辑场景：${sceneTarget?.sceneCode || ''}`} open={Boolean(sceneTarget)} onCancel={() => setSceneTarget(null)} onOk={saveScene} confirmLoading={submitting} destroyOnHidden>
        <Form form={sceneForm} layout="vertical">
          <Space size={12} wrap>
            <Form.Item name="ownerName" label="场景责任人" rules={[{ required: true }]}><Input /></Form.Item>
            <Form.Item name="dataOwner" label="数据责任人" rules={[{ required: true }]}><Input /></Form.Item>
            <Form.Item name="modelOwner" label="模型责任人" rules={[{ required: true }]}><Input /></Form.Item>
          </Space>
          <Space size={12} wrap>
            <Form.Item name="valueScore" label="价值评分 V" rules={[{ required: true }]}><InputNumber min={0} max={10} step={0.1} /></Form.Item>
            <Form.Item name="feasibilityScore" label="可行性 F" rules={[{ required: true }]}><InputNumber min={0} max={10} step={0.1} /></Form.Item>
            <Form.Item name="riskScore" label="风险 R" rules={[{ required: true }]}><InputNumber min={0} max={10} step={0.1} /></Form.Item>
            <Form.Item name="status" label="状态" rules={[{ required: true }]}><Select options={Object.entries(sceneStatus).map(([value, label]) => ({ value, label }))} style={{ width: 140 }} /></Form.Item>
          </Space>
          <Form.Item name="keyMetric" label="关键效果指标"><Input /></Form.Item>
          <Form.Item name="rollbackPlan" label="回退方案" rules={[{ required: true }]}><Input.TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>

      <Modal title="创建版本化评估集" open={datasetOpen} onCancel={() => setDatasetOpen(false)} onOk={createDataset} confirmLoading={submitting} width={700} destroyOnHidden>
        <Form form={datasetForm} layout="vertical">
          <Space size={12} wrap>
            <Form.Item name="datasetCode" label="评估集编码" rules={[{ required: true }]}><Input placeholder="DS-S-01" style={{ width: 200 }} /></Form.Item>
            <Form.Item name="sceneCode" label="场景" rules={[{ required: true }]}><Select options={sceneOptions} style={{ width: 260 }} /></Form.Item>
            <Form.Item name="version" label="版本" rules={[{ required: true }]}><InputNumber min={1} precision={0} /></Form.Item>
          </Space>
          <Form.Item name="datasetName" label="名称" rules={[{ required: true }]}><Input /></Form.Item>
          <Space size={12} wrap>
            <Form.Item name="windowStart" label="窗口开始" rules={[{ required: true, pattern: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, message: 'YYYY-MM-DD HH:mm:ss' }]}><Input placeholder="2026-09-01 00:00:00" style={{ width: 210 }} /></Form.Item>
            <Form.Item name="windowEnd" label="窗口结束（不含）" rules={[{ required: true, pattern: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, message: 'YYYY-MM-DD HH:mm:ss' }]}><Input placeholder="2026-10-01 00:00:00" style={{ width: 210 }} /></Form.Item>
          </Space>
          <Space size={12} wrap>
            <Form.Item name="requiredPositive" label="正样本门槛" rules={[{ required: true }]}><InputNumber min={1} precision={0} /></Form.Item>
            <Form.Item name="requiredNegative" label="负样本门槛" rules={[{ required: true }]}><InputNumber min={1} precision={0} /></Form.Item>
            <Form.Item name="sourceType" label="来源" rules={[{ required: true }]}><Select options={Object.entries(sourceLabels).map(([value, label]) => ({ value, label }))} style={{ width: 140 }} /></Form.Item>
            <Form.Item name="confidence" label="置信度" rules={[{ required: true }]} tooltip="短于 30 天必须小于 0.7"><InputNumber min={0.001} max={1} step={0.1} /></Form.Item>
          </Space>
          <Form.Item name="sourceRef" label="来源证据" rules={[{ required: true }]}><Input placeholder="来源表、查询批次或导出文件标识" /></Form.Item>
          <Form.Item name="ownerName" label="数据责任人" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="labelDefinition" label="标注口径" rules={[{ required: true }]}><Input.TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>

      <Modal title={`导入样本：${sampleTarget?.datasetCode || ''} v${sampleTarget?.version || ''}`} open={Boolean(sampleTarget)} onCancel={() => setSampleTarget(null)} onOk={importSamples} confirmLoading={submitting} width={760} destroyOnHidden>
        <Alert type="info" showIcon message="每批最多 2000 条；sampleKey 幂等，同键不同内容返回 409。sampleTime 必须落在评估窗口内。" style={{ marginBottom: 16 }} />
        <Form form={sampleForm} layout="vertical">
          <Form.Item name="samples" label="样本 JSON 数组" rules={[{ required: true }]}><Input.TextArea rows={16} placeholder={'[\n  {"sampleKey":"alarm-001","sampleTime":"2026-09-01 01:00:00","label":1,"assetId":"server-01","featureValues":{"alarmCount":120}}\n]'} /></Form.Item>
        </Form>
      </Modal>

      <Modal title={`录入基线：${baselineTarget?.metricCode || ''} ${baselineTarget?.metricName || ''}`} open={Boolean(baselineTarget)} onCancel={() => setBaselineTarget(null)} onOk={saveBaseline} confirmLoading={submitting} width={700} destroyOnHidden>
        <Alert type="info" showIcon message={baselineTarget?.formula} description={`所需输入由计算器 ${baselineTarget?.calcCode} 白名单校验；冻结后不可修改。`} style={{ marginBottom: 16 }} />
        <Form form={baselineForm} layout="vertical">
          <Space size={12} wrap>
            <Form.Item name="windowStart" label="基线窗口开始" rules={[{ required: true }]}><Input placeholder="2026-09-01 00:00:00" style={{ width: 230 }} /></Form.Item>
            <Form.Item name="windowEnd" label="基线窗口结束" rules={[{ required: true }]}><Input placeholder="2026-10-01 00:00:00" style={{ width: 230 }} /></Form.Item>
          </Space>
          <Form.Item name="input" label="冻结聚合输入（JSON）" rules={[{ required: true }]}><Input.TextArea rows={7} placeholder='{"totalRecoverySeconds":7200,"recoveredCount":8}' /></Form.Item>
          <Form.Item name="sourceEvidence" label="来源证据" rules={[{ required: true }]}><Input.TextArea rows={2} placeholder="记录只读查询、工单批次或可审计导出文件；不得填写演示数值充当真实基线" /></Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default ScenePage;
