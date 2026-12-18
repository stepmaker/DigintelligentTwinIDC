import { PageContainer } from '@ant-design/pro-components';
import { Button, Card, Descriptions, Drawer, Form, Input, InputNumber, Modal, Select, Space, Table, Tag, message } from 'antd';
import { Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createModel, createModelEvaluation, getModelDetail, getModels, type ModelEvaluation, type OpsModel } from '@/services/ops/model';
import { getSceneDatasets, getScenes, type OpsScene, type SceneDataset } from '@/services/ops/scene';

const modelTypeLabels = { rule: '规则', statistical: '统计', ml: '机器学习', external: '外部模型' };
const modelStatusLabels: Record<string, string> = { draft: '草稿', baseline: '规则基线', validated: '已评估', gray: '灰度', published: '已上线', retired: '已下线' };

const ModelPage: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [models, setModels] = useState<OpsModel[]>([]);
  const [scenes, setScenes] = useState<OpsScene[]>([]);
  const [datasets, setDatasets] = useState<SceneDataset[]>([]);
  const [sceneFilter, setSceneFilter] = useState<string>();
  const [createOpen, setCreateOpen] = useState(false);
  const [evalTarget, setEvalTarget] = useState<OpsModel | null>(null);
  const [detail, setDetail] = useState<{ model: OpsModel; evaluations: ModelEvaluation[] } | null>(null);
  const [createForm] = Form.useForm();
  const [evalForm] = Form.useForm();
  const createSceneCode = Form.useWatch('sceneCode', createForm);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [modelResult, sceneResult, datasetResult] = await Promise.all([
        getModels({ pageSize: 200, sceneCode: sceneFilter }),
        getScenes({ pageSize: 200 }),
        getSceneDatasets({ pageSize: 200 }),
      ]);
      setModels(modelResult.list);
      setScenes(sceneResult.list);
      setDatasets(datasetResult.list);
    } catch (error) {
      message.error((error as Error).message || '模型加载失败');
    } finally {
      setLoading(false);
    }
  }, [sceneFilter]);

  useEffect(() => { load(); }, [load]);

  const register = async () => {
    const values = await createForm.validateFields();
    setSubmitting(true);
    try {
      await createModel(values);
      message.success('模型版本已登记，未授权上线');
      setCreateOpen(false);
      await load();
    } catch (error) {
      message.error((error as Error).message || '模型登记失败');
    } finally {
      setSubmitting(false);
    }
  };

  const evaluate = async () => {
    if (!evalTarget) return;
    const values = await evalForm.validateFields();
    let baselineMetrics: Record<string, unknown> | undefined;
    if (values.baselineMetrics?.trim()) {
      try { baselineMetrics = JSON.parse(values.baselineMetrics); } catch { message.error('规则基线指标不是合法 JSON'); return; }
    }
    setSubmitting(true);
    try {
      await createModelEvaluation(evalTarget.id, { ...values, baselineMetrics });
      message.success('评估结果已保存并生成校验和');
      setEvalTarget(null);
      await load();
    } catch (error) {
      message.error((error as Error).message || '评估登记失败');
    } finally {
      setSubmitting(false);
    }
  };

  const showDetail = async (id: number) => {
    try { setDetail(await getModelDetail(id)); } catch (error) { message.error((error as Error).message); }
  };

  const sceneOptions = scenes.map((scene) => ({ value: scene.sceneCode, label: `${scene.sceneCode} ${scene.sceneName}` }));
  const datasetOptions = (sceneCode?: string, frozenOnly = false) => datasets
    .filter((dataset) => (!sceneCode || dataset.sceneCode === sceneCode) && (!frozenOnly || dataset.status === 'frozen'))
    .map((dataset) => ({ value: dataset.id, label: `${dataset.datasetCode} v${dataset.version}（${dataset.sampleCount} 样本${dataset.status === 'frozen' ? '，已冻结' : ''}）` }));

  return (
    <PageContainer
      header={{ title: '模型登记', subTitle: '场景、特征、评估集与版本全链路留痕；I0 不允许直接上线' }}
      extra={[<Button key="add" type="primary" icon={<Plus size={14} />} onClick={() => { createForm.resetFields(); createForm.setFieldsValue({ modelType: 'rule', status: 'draft' }); setCreateOpen(true); }}>登记版本</Button>]}
    >
      <Card>
        <Space style={{ marginBottom: 16 }}>
          <Select allowClear placeholder="按场景筛选" style={{ width: 260 }} value={sceneFilter} onChange={setSceneFilter} options={sceneOptions} />
          <Button icon={<RefreshCw size={14} />} onClick={load}>刷新</Button>
        </Space>
        <Table
          rowKey="id"
          loading={loading}
          dataSource={models}
          pagination={{ pageSize: 20 }}
          columns={[
            { title: '模型', key: 'model', render: (_: unknown, record) => <div><div style={{ fontWeight: 500 }}>{record.modelName}</div><div style={{ fontSize: 12, color: 'rgba(0,0,0,.45)' }}>{record.modelCode}</div></div> },
            { title: '场景', dataIndex: 'sceneCode', width: 90 },
            { title: '类型', dataIndex: 'modelType', width: 100, render: (value: keyof typeof modelTypeLabels) => <Tag>{modelTypeLabels[value] || value}</Tag> },
            { title: '版本', dataIndex: 'version', width: 100, render: (value: string) => <Tag color="blue">{value}</Tag> },
            { title: '状态', dataIndex: 'status', width: 100, render: (value: string) => <Tag color={value === 'baseline' ? 'cyan' : 'default'}>{modelStatusLabels[value] || value}</Tag> },
            { title: '输入特征', dataIndex: 'featureCodes', render: (values: string[]) => <Space size={4} wrap>{values.map((value) => <Tag key={value}>{value}</Tag>)}</Space> },
            { title: '责任人', dataIndex: 'ownerName', width: 120 },
            { title: '操作', key: 'action', width: 160, render: (_: unknown, record) => <Space><Button type="link" size="small" onClick={() => showDetail(record.id)}>评估记录</Button><Button type="link" size="small" onClick={() => { evalForm.resetFields(); evalForm.setFieldsValue({ datasetId: record.datasetId }); setEvalTarget(record); }}>登记评估</Button></Space> },
          ]}
        />
      </Card>

      <Modal title="登记模型版本" open={createOpen} onCancel={() => setCreateOpen(false)} onOk={register} confirmLoading={submitting} width={680} destroyOnHidden>
        <Form form={createForm} layout="vertical">
          <Space align="start" size={16}>
            <Form.Item name="modelCode" label="模型编码" rules={[{ required: true, pattern: /^[A-Za-z0-9_.-]{2,64}$/, message: '格式非法' }]} style={{ width: 240 }}><Input placeholder="MODEL-S-01" /></Form.Item>
            <Form.Item name="version" label="语义化版本" rules={[{ required: true, pattern: /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/, message: '如 1.0.0' }]} style={{ width: 150 }}><Input placeholder="1.0.0" /></Form.Item>
            <Form.Item name="status" label="登记状态" rules={[{ required: true }]} style={{ width: 150 }}><Select options={[{ value: 'draft', label: '草稿' }, { value: 'baseline', label: '规则基线' }]} /></Form.Item>
          </Space>
          <Form.Item name="modelName" label="模型名称" rules={[{ required: true }]}><Input /></Form.Item>
          <Space align="start" size={16}>
            <Form.Item name="sceneCode" label="所属场景" rules={[{ required: true }]} style={{ width: 280 }}><Select options={sceneOptions} /></Form.Item>
            <Form.Item name="modelType" label="模型类型" rules={[{ required: true }]} style={{ width: 160 }}><Select options={Object.entries(modelTypeLabels).map(([value, label]) => ({ value, label }))} /></Form.Item>
            <Form.Item name="ownerName" label="模型责任人" rules={[{ required: true }]} style={{ width: 180 }}><Input /></Form.Item>
          </Space>
          <Form.Item name="datasetId" label="关联评估集" rules={[{ required: true }]}><Select placeholder="先选择场景" options={datasetOptions(createSceneCode)} /></Form.Item>
          <Form.Item name="featureCodes" label="输入特征" rules={[{ required: true, type: 'array', min: 1, message: '至少一个特征' }]}><Select mode="tags" placeholder="输入已在特征清单登记的编码" tokenSeparators={[',']} /></Form.Item>
          <Form.Item name="trainingDatasetRef" label="训练集引用"><Input placeholder="可选，记录训练集编码与版本" /></Form.Item>
          <Form.Item name="description" label="说明"><Input.TextArea rows={3} /></Form.Item>
        </Form>
      </Modal>

      <Modal title={`登记评估：${evalTarget?.modelCode || ''} ${evalTarget?.version || ''}`} open={Boolean(evalTarget)} onCancel={() => setEvalTarget(null)} onOk={evaluate} confirmLoading={submitting} destroyOnHidden>
        <Form form={evalForm} layout="vertical">
          <Form.Item name="datasetId" label="已冻结评估集" rules={[{ required: true }]}><Select options={datasetOptions(evalTarget?.sceneCode, true)} /></Form.Item>
          <Space align="start" size={12} wrap>
            <Form.Item name="accuracy" label="准确率（0～1）" rules={[{ required: true }]}><InputNumber min={0} max={1} step={0.01} /></Form.Item>
            <Form.Item name="recall" label="召回率（0～1）" rules={[{ required: true }]}><InputNumber min={0} max={1} step={0.01} /></Form.Item>
            <Form.Item name="falsePositiveRate" label="误报率（0～1）" rules={[{ required: true }]}><InputNumber min={0} max={1} step={0.01} /></Form.Item>
            <Form.Item name="latencyMs" label="时延（ms）" rules={[{ required: true }]}><InputNumber min={0} /></Form.Item>
          </Space>
          <Form.Item name="baselineMetrics" label="规则基线对比（JSON，可选）"><Input.TextArea rows={3} placeholder='{"accuracy":0.8}' /></Form.Item>
        </Form>
      </Modal>

      <Drawer title={detail ? `${detail.model.modelName} · ${detail.model.version}` : '模型详情'} open={Boolean(detail)} onClose={() => setDetail(null)} width={760}>
        {detail && <>
          <Descriptions column={2} size="small" bordered items={[{ key: 'code', label: '模型编码', children: detail.model.modelCode }, { key: 'scene', label: '场景', children: detail.model.sceneCode }, { key: 'owner', label: '责任人', children: detail.model.ownerName }, { key: 'status', label: '状态', children: modelStatusLabels[detail.model.status] || detail.model.status }]} />
          <Table style={{ marginTop: 20 }} rowKey="id" size="small" dataSource={detail.evaluations} pagination={false} locale={{ emptyText: '尚无评估记录' }} columns={[{ title: '评估编号', dataIndex: 'evalNo', width: 190 }, { title: '准确率', dataIndex: 'accuracy' }, { title: '召回率', dataIndex: 'recall' }, { title: '误报率', dataIndex: 'falsePositiveRate' }, { title: '时延(ms)', dataIndex: 'latencyMs' }, { title: '样本', dataIndex: 'sampleCount' }, { title: '评估人', dataIndex: 'evaluatedBy' }]} />
        </>}
      </Drawer>
    </PageContainer>
  );
};

export default ModelPage;
