import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Timeline,
  Typography,
  message,
} from 'antd';
import { Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  changeAlgoRisk,
  createAlgoAsset,
  getAlgoAssetDetail,
  getAlgoAssets,
  updateAlgoAsset,
} from '@/services/algo/asset';
import type {
  AlgoAssetDetail,
  AlgoAssetSummary,
  AlgoLifecycleEvent,
} from '@/services/algo/types';
import AssetLineageTab from './LineageTab';
import { getModels, type OpsModel } from '@/services/ops/model';
import { getScenes, type OpsScene } from '@/services/ops/scene';

const KIND_LABELS: Record<string, string> = {
  rule: '规则',
  ml: '机器学习',
  external: '外部模型',
};
const RISK_LABELS: Record<number, string> = { 1: '一级（高）', 2: '二级（中）', 3: '三级（低）' };
const RISK_COLORS: Record<number, string> = { 1: 'red', 2: 'orange', 3: 'green' };
const EXEC_MODE_LABELS: Record<string, string> = {
  simulate: '仿真推演',
  assist: '辅助建议',
  shadow: '影子',
  auto: '自动决策',
};
const LIFECYCLE_LABELS: Record<string, string> = {
  draft: '草稿',
  developing: '开发中',
  gated: '已过门禁',
  approved: '已审批',
  published: '已发布',
  deprecated: '已弃用',
  retired: '已下线',
};
const VERIFY_LABELS: Record<string, string> = {
  unverified: '未校验',
  verified: '已校验',
  failed: '校验失败',
};
const GATE_RESULT_LABELS: Record<string, string> = {
  pass: '通过',
  blocked: '已阻断',
  insufficient: '样本不足',
};
const CHANNEL_LABELS: Record<string, string> = {
  shadow: '影子',
  canary: '灰度',
  active: '全量',
  rolled_back: '已回滚',
  retired: '已下线',
};
const CONCLUSION_LABELS: Record<string, string> = {
  pending: '待审批',
  approved: '已通过',
  rejected: '已拒绝',
  expired: '已过期',
};

function labelOf(dict: Record<string, string>, key: string): string {
  return dict[key] ?? key ?? '—';
}

const EMPTY_TEXT = '未登记';

const AlgorithmAssetPage: React.FC = () => {
  const access = useAccess();
  useGovernanceIdentity();
  const [list, setList] = useState<AlgoAssetSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [scenes, setScenes] = useState<OpsScene[]>([]);
  const [models, setModels] = useState<OpsModel[]>([]);
  const [filters, setFilters] = useState<{
    keyword?: string;
    riskLevel?: number;
    lifecycleStatus?: string;
    sceneCode?: string;
  }>({});

  const [detail, setDetail] = useState<AlgoAssetDetail>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [registerError, setRegisterError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [editTarget, setEditTarget] = useState<AlgoAssetDetail>();
  const [riskTarget, setRiskTarget] = useState<AlgoAssetSummary>();
  const [registerForm] = Form.useForm();
  const [editForm] = Form.useForm();
  const [riskForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getAlgoAssets({ page, pageSize, ...filters });
      setList(result.list);
      setTotal(result.total);
      setLoadError(undefined);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : '算法资产加载失败');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, filters]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    Promise.all([getScenes({ pageSize: 200 }), getModels({ pageSize: 200 })])
      .then(([sceneResult, modelResult]) => {
        setScenes(sceneResult.list);
        setModels(modelResult.list);
      })
      .catch(() => {
        // 下拉选项加载失败不影响台账主体展示
      });
  }, []);

  const openDetail = async (algoCode: string) => {
    setDetailLoading(true);
    try {
      setDetail(await getAlgoAssetDetail(algoCode));
    } catch (error) {
      message.error(error instanceof Error ? error.message : '资产详情加载失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const submitRegister = async () => {
    const values = await registerForm.validateFields();
    setSubmitting(true);
    setRegisterError(undefined);
    try {
      await createAlgoAsset({
        modelId: values.modelId,
        riskLevel: values.riskLevel,
        execMode: values.execMode,
        bizScene: values.bizScene || undefined,
        ownerDept: values.ownerDept || undefined,
        repoUrl: values.repoUrl || undefined,
        tags: values.tags
          ? String(values.tags)
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean)
          : undefined,
      });
      message.success('算法资产已登记');
      setRegisterOpen(false);
      await load();
    } catch (error) {
      setRegisterError(error instanceof Error ? error.message : '算法资产登记失败');
    } finally {
      setSubmitting(false);
    }
  };

  const submitEdit = async () => {
    if (!editTarget) return;
    const values = await editForm.validateFields();
    setSubmitting(true);
    try {
      await updateAlgoAsset(editTarget.asset.algoCode, {
        bizScene: values.bizScene || null,
        ownerName: values.ownerName,
        ownerDept: values.ownerDept || null,
        repoUrl: values.repoUrl || null,
        commitSha: values.commitSha || null,
        envBaseline: values.envBaseline || null,
        execMode: values.execMode,
        lifecycleStatus: values.lifecycleStatus,
        tags: values.tags
          ? String(values.tags)
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean)
          : null,
      });
      message.success('治理属性已更新');
      setEditTarget(undefined);
      await Promise.all([load(), openDetail(editTarget.asset.algoCode)]);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '更新失败');
    } finally {
      setSubmitting(false);
    }
  };

  const submitRisk = async () => {
    if (!riskTarget) return;
    const values = await riskForm.validateFields();
    setSubmitting(true);
    try {
      const result = await changeAlgoRisk(riskTarget.algoCode, values);
      message.success(
        result.downgraded
          ? `风险等级已调整为${RISK_LABELS[result.riskLevel]}，执行模式自动下调为${
              EXEC_MODE_LABELS[result.execMode] ?? result.execMode
            }`
          : `风险等级已调整为${RISK_LABELS[result.riskLevel]}`,
      );
      setRiskTarget(undefined);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '风险定级失败');
    } finally {
      setSubmitting(false);
    }
  };

  const openRegister = () => {
    registerForm.resetFields();
    registerForm.setFieldsValue({ riskLevel: 2, execMode: 'assist' });
    setRegisterError(undefined);
    setRegisterOpen(true);
  };

  const openEdit = async (algoCode: string) => {
    try {
      const data = await getAlgoAssetDetail(algoCode);
      const tags = Array.isArray(data.asset.tags) ? (data.asset.tags as string[]).join(',') : '';
      editForm.setFieldsValue({
        ownerName: data.asset.ownerName,
        ownerDept: data.asset.ownerDept,
        bizScene: data.asset.bizScene,
        repoUrl: data.asset.repoUrl,
        commitSha: data.asset.commitSha,
        envBaseline: data.asset.envBaseline,
        execMode: data.asset.execMode,
        lifecycleStatus: data.asset.lifecycleStatus,
        tags,
      });
      setEditTarget(data);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '资产详情加载失败');
    }
  };

  const sceneOptions = scenes.map((scene) => ({
    value: scene.sceneCode,
    label: `${scene.sceneCode} ${scene.sceneName}`,
  }));
  const modelOptions = models.map((model) => ({
    value: model.id,
    label: `${model.modelCode} v${model.version} · ${model.modelName}`,
  }));

  const detailAsset = detail?.asset;

  return (
    <PageContainer
      header={{
        title: '算法资产台账',
        subTitle: '存量模型纳入统一治理：风险分级、执行模式、责任人与溯源四元组',
      }}
      extra={
        <Space>
          {access.canAlgoWrite ? (
            <Button type="primary" icon={<Plus size={14} />} onClick={openRegister}>
              登记算法资产
            </Button>
          ) : null}
          <Button icon={<RefreshCw size={14} />} onClick={load} loading={loading}>
            刷新
          </Button>
        </Space>
      }
    >
      {loadError ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 16 }}
          message="算法资产加载失败"
          description={loadError}
          action={
            <Button size="small" onClick={load}>
              重试
            </Button>
          }
        />
      ) : null}

      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search
            allowClear
            placeholder="按算法编码 / 名称 / 责任人搜索"
            style={{ width: 280 }}
            onSearch={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, keyword: value || undefined }));
            }}
          />
          <Select
            allowClear
            placeholder="风险等级"
            style={{ width: 140 }}
            options={[1, 2, 3].map((level) => ({
              value: level,
              label: RISK_LABELS[level],
            }))}
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, riskLevel: value }));
            }}
          />
          <Select
            allowClear
            placeholder="生命周期"
            style={{ width: 150 }}
            options={Object.entries(LIFECYCLE_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, lifecycleStatus: value }));
            }}
          />
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="所属场景"
            style={{ width: 220 }}
            options={sceneOptions}
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, sceneCode: value }));
            }}
          />
        </Space>

        <Table<AlgoAssetSummary>
          rowKey="id"
          loading={loading}
          dataSource={list}
          scroll={{ x: 1240 }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            showTotal: (count) => `共 ${count} 条`,
            onChange: (nextPage, nextSize) => {
              setPage(nextPage);
              setPageSize(nextSize);
            },
          }}
          columns={[
            {
              title: '算法',
              key: 'algo',
              width: 240,
              render: (_: unknown, record) => (
                <div>
                  <div style={{ fontWeight: 500 }}>{record.modelName}</div>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {record.algoCode} · v{record.modelVersion}
                  </Typography.Text>
                </div>
              ),
            },
            {
              title: '场景',
              key: 'scene',
              width: 170,
              render: (_: unknown, record) =>
                record.sceneName
                  ? `${record.sceneCode} ${record.sceneName}`
                  : record.sceneCode,
            },
            {
              title: '类别',
              dataIndex: 'kind',
              width: 100,
              render: (value: string) => <Tag>{labelOf(KIND_LABELS, value)}</Tag>,
            },
            {
              title: '风险等级',
              dataIndex: 'riskLevel',
              width: 110,
              render: (value: number) => (
                <Tag color={RISK_COLORS[value]}>{RISK_LABELS[value] ?? value}</Tag>
              ),
            },
            {
              title: '执行模式',
              dataIndex: 'execMode',
              width: 110,
              render: (value: string) => (
                <Tag color={value === 'auto' ? 'red' : 'blue'}>
                  {labelOf(EXEC_MODE_LABELS, value)}
                </Tag>
              ),
            },
            {
              title: '生命周期',
              dataIndex: 'lifecycleStatus',
              width: 110,
              render: (value: string) => <Tag>{labelOf(LIFECYCLE_LABELS, value)}</Tag>,
            },
            { title: '责任人', dataIndex: 'ownerName', width: 110 },
            { title: '更新时间', dataIndex: 'updateTime', width: 170 },
            {
              title: '操作',
              key: 'action',
              width: 190,
              fixed: 'right',
              render: (_: unknown, record) => (
                <Space size={0}>
                  <Button type="link" size="small" onClick={() => openDetail(record.algoCode)}>
                    详情
                  </Button>
                  {access.canAlgoWrite ? (
                    <Button type="link" size="small" onClick={() => openEdit(record.algoCode)}>
                      编辑
                    </Button>
                  ) : null}
                  {access.canAlgoExecute ? (
                    <Button
                      type="link"
                      size="small"
                      onClick={() => {
                        riskForm.resetFields();
                        riskForm.setFieldsValue({ riskLevel: record.riskLevel });
                        setRiskTarget(record);
                      }}
                    >
                      风险定级
                    </Button>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="登记算法资产"
        open={registerOpen}
        onCancel={() => setRegisterOpen(false)}
        onOk={submitRegister}
        confirmLoading={submitting}
        width={620}
        destroyOnHidden
      >
        {registerError ? (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 12 }}
            message={registerError}
          />
        ) : null}
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="只能登记智慧运维已存在的模型版本；算法编码与模型编码保持一致，不允许另建台账。"
        />
        <Form form={registerForm} layout="vertical">
          <Form.Item
            name="modelId"
            label="模型版本"
            rules={[{ required: true, message: '请选择已存在的模型版本' }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="选择模型编码与版本"
              options={modelOptions}
            />
          </Form.Item>
          <Space align="start" size={16} wrap>
            <Form.Item name="riskLevel" label="风险等级" rules={[{ required: true }]} style={{ width: 160 }}>
              <Select
                options={[1, 2, 3].map((level) => ({ value: level, label: RISK_LABELS[level] }))}
              />
            </Form.Item>
            <Form.Item name="execMode" label="执行模式" rules={[{ required: true }]} style={{ width: 160 }}>
              <Select
                options={Object.entries(EXEC_MODE_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            </Form.Item>
            <Form.Item name="ownerDept" label="责任部门" style={{ width: 180 }}>
              <Input placeholder="可选" />
            </Form.Item>
          </Space>
          <Form.Item name="bizScene" label="业务场景（孪生展示名）">
            <Input placeholder="如 容量穿越预测" />
          </Form.Item>
          <Form.Item name="repoUrl" label="代码仓库地址">
            <Input placeholder="https://… 或 git@…" />
          </Form.Item>
          <Form.Item name="tags" label="标签（英文逗号分隔）">
            <Input placeholder="如 信创,核心链路" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`编辑治理属性：${editTarget?.asset.algoCode ?? ''}`}
        open={Boolean(editTarget)}
        onCancel={() => setEditTarget(undefined)}
        onOk={submitEdit}
        confirmLoading={submitting}
        width={640}
        destroyOnHidden
      >
        <Form form={editForm} layout="vertical">
          <Space align="start" size={16} wrap>
            <Form.Item
              name="ownerName"
              label="责任人"
              rules={[{ required: true, message: '责任人必填' }]}
              style={{ width: 200 }}
            >
              <Input />
            </Form.Item>
            <Form.Item name="ownerDept" label="责任部门" style={{ width: 200 }}>
              <Input />
            </Form.Item>
            <Form.Item name="execMode" label="执行模式" style={{ width: 160 }}>
              <Select
                options={Object.entries(EXEC_MODE_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
            </Form.Item>
          </Space>
          <Space align="start" size={16} wrap>
            <Form.Item name="lifecycleStatus" label="生命周期" style={{ width: 180 }}>
              <Select
                options={[
                  ...(editTarget ? [editTarget.asset.lifecycleStatus] : []),
                  ...(editTarget?.lifecycleNext ?? []),
                ].map((value) => ({ value, label: labelOf(LIFECYCLE_LABELS, value) }))}
              />
            </Form.Item>
            <Form.Item name="envBaseline" label="环境基线" style={{ width: 200 }}>
              <Input placeholder="如 py311-offline-v3" />
            </Form.Item>
            <Form.Item name="commitSha" label="提交号" style={{ width: 300 }}>
              <Input placeholder="40 位十六进制" maxLength={40} />
            </Form.Item>
          </Space>
          <Form.Item name="bizScene" label="业务场景">
            <Input />
          </Form.Item>
          <Form.Item name="repoUrl" label="代码仓库地址">
            <Input />
          </Form.Item>
          <Form.Item name="tags" label="标签（英文逗号分隔）">
            <Input />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`风险定级：${riskTarget?.algoCode ?? ''}`}
        open={Boolean(riskTarget)}
        onCancel={() => setRiskTarget(undefined)}
        onOk={submitRisk}
        confirmLoading={submitting}
        width={520}
        destroyOnHidden
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="风险调高时执行模式会自动下调至该等级上限；变更后需重新门禁与审批（A2 生效）。"
        />
        <Form form={riskForm} layout="vertical">
          <Form.Item name="riskLevel" label="新风险等级" rules={[{ required: true }]}>
            <Select
              options={[1, 2, 3].map((level) => ({ value: level, label: RISK_LABELS[level] }))}
            />
          </Form.Item>
          <Form.Item
            name="reason"
            label="变更理由"
            rules={[{ required: true, message: '风险变更理由必填' }]}
          >
            <Input.TextArea rows={3} maxLength={512} showCount />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={detailAsset ? `${detailAsset.modelName} · ${detailAsset.algoCode}` : '算法资产详情'}
        open={Boolean(detail) || detailLoading}
        onClose={() => setDetail(undefined)}
        width={920}
        loading={detailLoading}
      >
        {detailAsset && detail ? (
          <Tabs
            items={[
              {
                key: 'basic',
                label: '基本信息',
                children: (
                  <Space direction="vertical" size={16} style={{ width: '100%' }}>
                    <Descriptions column={2} size="small" bordered>
                      <Descriptions.Item label="算法编码">{detailAsset.algoCode}</Descriptions.Item>
                      <Descriptions.Item label="模型版本">v{detailAsset.modelVersion}</Descriptions.Item>
                      <Descriptions.Item label="模型名称">{detailAsset.modelName}</Descriptions.Item>
                      <Descriptions.Item label="模型状态">{detailAsset.modelStatus}</Descriptions.Item>
                      <Descriptions.Item label="场景">
                        {detailAsset.sceneName
                          ? `${detailAsset.sceneCode} ${detailAsset.sceneName}`
                          : detailAsset.sceneCode}
                      </Descriptions.Item>
                      <Descriptions.Item label="类别">
                        {labelOf(KIND_LABELS, detailAsset.kind)}
                      </Descriptions.Item>
                      <Descriptions.Item label="风险等级">
                        <Tag color={RISK_COLORS[detailAsset.riskLevel]}>
                          {RISK_LABELS[detailAsset.riskLevel] ?? detailAsset.riskLevel}
                        </Tag>
                      </Descriptions.Item>
                      <Descriptions.Item label="执行模式">
                        {labelOf(EXEC_MODE_LABELS, detailAsset.execMode)}
                      </Descriptions.Item>
                      <Descriptions.Item label="生命周期">
                        {labelOf(LIFECYCLE_LABELS, detailAsset.lifecycleStatus)}
                      </Descriptions.Item>
                      <Descriptions.Item label="责任人">{detailAsset.ownerName}</Descriptions.Item>
                      <Descriptions.Item label="责任部门">
                        {detailAsset.ownerDept || EMPTY_TEXT}
                      </Descriptions.Item>
                      <Descriptions.Item label="业务场景">
                        {detailAsset.bizScene || EMPTY_TEXT}
                      </Descriptions.Item>
                      <Descriptions.Item label="环境基线">
                        {detailAsset.envBaseline || EMPTY_TEXT}
                      </Descriptions.Item>
                      <Descriptions.Item label="代码仓库">
                        {detailAsset.repoUrl || EMPTY_TEXT}
                      </Descriptions.Item>
                      <Descriptions.Item label="说明" span={2}>
                        {detailAsset.description || EMPTY_TEXT}
                      </Descriptions.Item>
                    </Descriptions>
                    <div>
                      <Typography.Text type="secondary">标签</Typography.Text>
                      <div style={{ marginTop: 6 }}>
                        <Space wrap size={[8, 8]}>
                          {Array.isArray(detailAsset.tags) && detailAsset.tags.length > 0 ? (
                            (detailAsset.tags as string[]).map((tag) => <Tag key={tag}>{tag}</Tag>)
                          ) : (
                            <Typography.Text type="secondary">未登记</Typography.Text>
                          )}
                        </Space>
                      </div>
                    </div>
                  </Space>
                ),
              },
              {
                key: 'trace',
                label: '溯源四元组',
                children: (
                  <Space direction="vertical" size={16} style={{ width: '100%' }}>
                    <Descriptions column={1} size="small" bordered>
                      <Descriptions.Item label="模型版本">
                        {detailAsset.algoCode} v{detailAsset.modelVersion}
                      </Descriptions.Item>
                      <Descriptions.Item label="数据集校验和">
                        {detail.dataset?.checksum ? (
                          <Space direction="vertical" size={0}>
                            <Typography.Text code>{detail.dataset.checksum}</Typography.Text>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              {detail.dataset.datasetCode} v{detail.dataset.version} ·{' '}
                              {detail.dataset.status === 'frozen' ? '已冻结' : detail.dataset.status}
                            </Typography.Text>
                          </Space>
                        ) : (
                          detailAsset.datasetId ? '数据集未冻结或校验和缺失' : EMPTY_TEXT
                        )}
                      </Descriptions.Item>
                      <Descriptions.Item label="特征版本集">
                        {detail.features.length > 0 ? (
                          <Space wrap size={[8, 8]}>
                            {detail.features.map((feature) => (
                              <Tag key={`${feature.code}-${feature.version}`}>
                                {feature.code} v{feature.version}
                                {feature.status === 1 ? '' : '（停用）'}
                              </Tag>
                            ))}
                          </Space>
                        ) : (
                          EMPTY_TEXT
                        )}
                      </Descriptions.Item>
                      <Descriptions.Item label="提交号">
                        {detailAsset.commitSha ? (
                          <Typography.Text code>{detailAsset.commitSha}</Typography.Text>
                        ) : (
                          EMPTY_TEXT
                        )}
                      </Descriptions.Item>
                    </Descriptions>
                    <Card size="small" title="关联数据集">
                      {detail.dataset ? (
                        <Descriptions column={2} size="small">
                          <Descriptions.Item label="数据集">
                            {detail.dataset.datasetCode} v{detail.dataset.version}
                          </Descriptions.Item>
                          <Descriptions.Item label="名称">
                            {detail.dataset.datasetName}
                          </Descriptions.Item>
                          <Descriptions.Item label="样本数">
                            {detail.dataset.sampleCount}
                          </Descriptions.Item>
                          <Descriptions.Item label="正/负样本">
                            {detail.dataset.positiveCount} / {detail.dataset.negativeCount}
                          </Descriptions.Item>
                        </Descriptions>
                      ) : (
                        <Typography.Text type="secondary">未关联评估集</Typography.Text>
                      )}
                    </Card>
                    <Card size="small" title="关联血缘">
                      {detail.lineage.length > 0 ? (
                        <Table
                          rowKey={(record) =>
                            `${record.batchId}-${record.upstreamId}-${record.downstreamId}`
                          }
                          size="small"
                          pagination={false}
                          dataSource={detail.lineage}
                          scroll={{ x: 720 }}
                          columns={[
                            { title: '任务类型', dataIndex: 'jobType', width: 100 },
                            {
                              title: '上游',
                              key: 'upstream',
                              render: (_: unknown, record) =>
                                `${record.upstreamType}:${record.upstreamId}`,
                            },
                            {
                              title: '下游',
                              key: 'downstream',
                              render: (_: unknown, record) =>
                                `${record.downstreamType}:${record.downstreamId}`,
                            },
                            { title: '时间', dataIndex: 'createTime', width: 170 },
                          ]}
                        />
                      ) : (
                        <Typography.Text type="secondary">
                          暂无血缘记录（血缘由算法侧显式上报）
                        </Typography.Text>
                      )}
                    </Card>
                  </Space>
                ),
              },
              {
                key: 'lineage',
                label: '血缘',
                children: (
                  <AssetLineageTab
                    algoCode={detailAsset.algoCode}
                    canWrite={access.canAlgoWrite}
                  />
                ),
              },
              {
                key: 'packages',
                label: `算法包（${detail.packages.length}）`,
                children: (
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={false}
                    dataSource={detail.packages}
                    scroll={{ x: 780 }}
                    locale={{ emptyText: '尚未登记算法包' }}
                    columns={[
                      { title: '包编号', dataIndex: 'packageNo', width: 200 },
                      { title: '版本', dataIndex: 'modelVersion', width: 90 },
                      { title: '运行时', dataIndex: 'runtimeType', width: 120 },
                      { title: '入口', dataIndex: 'entrypoint', width: 140 },
                      {
                        title: '校验状态',
                        dataIndex: 'verifyStatus',
                        width: 110,
                        render: (value: string) => (
                          <Tag color={value === 'verified' ? 'green' : value === 'failed' ? 'red' : 'default'}>
                            {labelOf(VERIFY_LABELS, value)}
                          </Tag>
                        ),
                      },
                      { title: '登记时间', dataIndex: 'createTime', width: 170 },
                    ]}
                  />
                ),
              },
              {
                key: 'governance',
                label: '门禁与发布',
                children: (
                  <Space direction="vertical" size={16} style={{ width: '100%' }}>
                    <Card size="small" title="最近门禁">
                      <Table
                        rowKey="id"
                        size="small"
                        pagination={false}
                        dataSource={detail.gateRuns}
                        scroll={{ x: 720 }}
                        locale={{ emptyText: '尚无门禁记录' }}
                        columns={[
                          { title: '门禁编号', dataIndex: 'gateRunNo', width: 190 },
                          {
                            title: '结论',
                            dataIndex: 'result',
                            width: 110,
                            render: (value: string) => (
                              <Tag color={value === 'pass' ? 'green' : value === 'blocked' ? 'red' : 'orange'}>
                                {labelOf(GATE_RESULT_LABELS, value)}
                              </Tag>
                            ),
                          },
                          { title: '阻断原因', dataIndex: 'blockedReasons' },
                          { title: '执行人', dataIndex: 'executedBy', width: 100 },
                          { title: '执行时间', dataIndex: 'executedAt', width: 170 },
                        ]}
                      />
                    </Card>
                    <Card size="small" title="发布轨迹">
                      <Table
                        rowKey="id"
                        size="small"
                        pagination={false}
                        dataSource={detail.releases}
                        scroll={{ x: 720 }}
                        locale={{ emptyText: '尚无发布记录' }}
                        columns={[
                          { title: '发布编号', dataIndex: 'releaseNo', width: 190 },
                          {
                            title: '通道',
                            dataIndex: 'channel',
                            width: 100,
                            render: (value: string) => (
                              <Tag>{labelOf(CHANNEL_LABELS, value)}</Tag>
                            ),
                          },
                          { title: '版本', dataIndex: 'modelVersion', width: 90 },
                          { title: '操作人', dataIndex: 'operatorName', width: 100 },
                          { title: '开始时间', dataIndex: 'startedAt', width: 170 },
                          { title: '结束时间', dataIndex: 'endedAt', width: 170 },
                        ]}
                      />
                    </Card>
                    <Card size="small" title="准入审批">
                      <Table
                        rowKey="id"
                        size="small"
                        pagination={false}
                        dataSource={detail.approvals}
                        scroll={{ x: 720 }}
                        locale={{ emptyText: '尚无审批记录' }}
                        columns={[
                          { title: '审批编号', dataIndex: 'approvalNo', width: 190 },
                          {
                            title: '结论',
                            dataIndex: 'conclusion',
                            width: 100,
                            render: (value: string) => (
                              <Tag>{labelOf(CONCLUSION_LABELS, value)}</Tag>
                            ),
                          },
                          { title: '变更单', dataIndex: 'itopChangeId', width: 140 },
                          { title: '提交人', dataIndex: 'createBy', width: 100 },
                          { title: '提交时间', dataIndex: 'createTime', width: 170 },
                        ]}
                      />
                    </Card>
                  </Space>
                ),
              },
              {
                key: 'timeline',
                label: '生命周期时间线',
                children: (
                  <Timeline
                    items={detail.lifecycle.map((event: AlgoLifecycleEvent) => ({
                      key: `${event.time}-${event.type}-${event.title}`,
                      children: (
                        <div>
                          <Typography.Text strong>{event.title}</Typography.Text>
                          <div style={{ fontSize: 12, color: 'rgba(0,0,0,.45)' }}>
                            {event.time} · {event.operator}
                          </div>
                          {event.detail ? <div>{event.detail}</div> : null}
                        </div>
                      ),
                    }))}
                  />
                ),
              },
            ]}
          />
        ) : null}
      </Drawer>
    </PageContainer>
  );
};

export default AlgorithmAssetPage;
