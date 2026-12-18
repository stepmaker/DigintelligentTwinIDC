import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  createAlgoPackage,
  getAlgoPackages,
  verifyAlgoPackage,
} from '@/services/algo/package';
import type {
  AlgoPackageItem,
  AlgoVerifyCheck,
  AlgoVerifyDetail,
} from '@/services/algo/types';
import { getModels, type OpsModel } from '@/services/ops/model';

const VERIFY_LABELS: Record<string, string> = {
  unverified: '未校验',
  verified: '已校验',
  failed: '校验失败',
};
const VERIFY_COLORS: Record<string, string> = {
  unverified: 'default',
  verified: 'green',
  failed: 'red',
};
const CHECK_RESULT_LABELS: Record<string, string> = {
  pass: '通过',
  fail: '未通过',
  skipped: '不适用',
};
const CHECK_RESULT_COLORS: Record<string, string> = {
  pass: 'green',
  fail: 'red',
  skipped: 'default',
};

const MANIFEST_PLACEHOLDER = `{
  "algo_code": "MODEL-S-05",
  "version": "1.2.0",
  "kind": "ml",
  "runtime_type": "internal-http",
  "entrypoint": "POST /predict",
  "runtime_url": "http://127.0.0.1:18080",
  "env_baseline": "py311-offline-v3",
  "risk_level": 2,
  "exec_mode": "assist",
  "features": [{ "code": "cpu_avg_15m", "version": 2 }],
  "datasets": [{ "dataset_code": "DS-S-05", "version": 1, "checksum": "…64 位十六进制…" }],
  "metrics": { "accuracy": 0.83, "p95_latency_ms": 420 },
  "requirements": "numpy==1.26.4"
}`;

function parseJsonInput(value?: string): Record<string, unknown> | string | undefined {
  const text = String(value || '').trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('不是合法 JSON');
  }
}

const AlgorithmPackagePage: React.FC = () => {
  const access = useAccess();
  useGovernanceIdentity();
  const [list, setList] = useState<AlgoPackageItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [filters, setFilters] = useState<{ keyword?: string; verifyStatus?: string }>({});
  const [models, setModels] = useState<OpsModel[]>([]);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [verifyTarget, setVerifyTarget] = useState<AlgoPackageItem>();
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{
    packageNo: string;
    verifyStatus: string;
    verifyTime: string;
    checks: AlgoVerifyCheck[];
  }>();
  const [detailTarget, setDetailTarget] = useState<AlgoPackageItem>();
  const [registerForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getAlgoPackages({ page, pageSize, ...filters });
      setList(result.list);
      setTotal(result.total);
      setLoadError(undefined);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : '算法包加载失败');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, filters]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    getModels({ pageSize: 200 })
      .then((result) => setModels(result.list))
      .catch(() => {
        // 模型下拉加载失败不影响列表展示
      });
  }, []);

  const openRegister = () => {
    registerForm.resetFields();
    setFormError(undefined);
    setRegisterOpen(true);
  };

  const submitRegister = async () => {
    const values = await registerForm.validateFields();
    setSubmitting(true);
    setFormError(undefined);
    try {
      const manifest = parseJsonInput(values.manifest);
      if (!manifest || typeof manifest === 'string') {
        setFormError('manifest 必须是 JSON 对象');
        return;
      }
      const sbom = parseJsonInput(values.sbom);
      if (typeof sbom === 'string') {
        setFormError('SBOM 必须是 JSON 对象');
        return;
      }
      await createAlgoPackage({
        modelId: values.modelId,
        packageUri: values.packageUri || undefined,
        manifest,
        sbom: sbom as Record<string, unknown> | undefined,
      });
      message.success('算法包已登记，请发起校验');
      setRegisterOpen(false);
      await load();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '算法包登记失败');
    } finally {
      setSubmitting(false);
    }
  };

  const runVerify = async () => {
    if (!verifyTarget) return;
    setVerifying(true);
    try {
      const result = await verifyAlgoPackage(verifyTarget.packageNo);
      setVerifyResult(result);
      if (result.verifyStatus === 'verified') {
        message.success('校验通过');
      } else {
        message.warning('校验未通过，请查看逐项原因');
      }
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : '算法包校验失败');
    } finally {
      setVerifying(false);
      setVerifyTarget(undefined);
    }
  };

  const modelOptions = models.map((model) => ({
    value: model.id,
    label: `${model.modelCode} v${model.version} · ${model.modelName}`,
  }));

  const renderChecks = (detail: AlgoVerifyDetail | null | undefined) => {
    const checks = detail?.checks ?? [];
    if (checks.length === 0) {
      return <Typography.Text type="secondary">尚无校验明细</Typography.Text>;
    }
    return (
      <Space direction="vertical" size={8} style={{ width: '100%' }}>
        {checks.map((check) => (
          <div key={check.key}>
            <Space>
              <Tag color={CHECK_RESULT_COLORS[check.result]}>
                {CHECK_RESULT_LABELS[check.result] ?? check.result}
              </Tag>
              <Typography.Text strong>{check.name}</Typography.Text>
            </Space>
            <div style={{ fontSize: 12, color: 'rgba(0,0,0,.65)' }}>{check.message}</div>
          </div>
        ))}
      </Space>
    );
  };

  return (
    <PageContainer
      header={{
        title: '算法包与环境基线',
        subTitle: '登记 manifest、依赖校验和与 SBOM，校验不通过不允许进入门禁',
      }}
      extra={
        <Space>
          {access.canAlgoWrite ? (
            <Button type="primary" icon={<Plus size={14} />} onClick={openRegister}>
              登记算法包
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
          message="算法包加载失败"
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
            placeholder="按包编号 / 算法编码 / 名称搜索"
            style={{ width: 300 }}
            onSearch={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, keyword: value || undefined }));
            }}
          />
          <Select
            allowClear
            placeholder="校验状态"
            style={{ width: 150 }}
            options={Object.entries(VERIFY_LABELS).map(([value, label]) => ({ value, label }))}
            onChange={(value) => {
              setPage(1);
              setFilters((prev) => ({ ...prev, verifyStatus: value }));
            }}
          />
        </Space>

        <Table<AlgoPackageItem>
          rowKey="id"
          loading={loading}
          dataSource={list}
          scroll={{ x: 1180 }}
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
              title: '算法包',
              key: 'package',
              width: 260,
              render: (_: unknown, record) => (
                <div>
                  <div style={{ fontWeight: 500 }}>{record.packageNo}</div>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {record.packageUri || '未登记包地址'}
                  </Typography.Text>
                </div>
              ),
            },
            {
              title: '算法',
              key: 'model',
              width: 220,
              render: (_: unknown, record) => (
                <div>
                  <div>{record.modelName}</div>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {record.modelCode} · v{record.modelVersion}
                  </Typography.Text>
                </div>
              ),
            },
            {
              title: '运行时契约',
              key: 'runtime',
              width: 190,
              render: (_: unknown, record) => (
                <div>
                  <Tag>{record.runtimeType}</Tag>
                  <div style={{ fontSize: 12, color: 'rgba(0,0,0,.45)' }}>
                    {record.manifest.entrypoint || record.entrypoint || '未声明入口'}
                  </div>
                </div>
              ),
            },
            {
              title: 'manifest 摘要',
              key: 'manifest',
              width: 200,
              render: (_: unknown, record) => (
                <Space direction="vertical" size={0}>
                  <Typography.Text>
                    特征 {record.manifest.featureCount} · 数据集 {record.manifest.datasetCount}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    基线 {record.manifest.envBaseline || '未登记'}
                  </Typography.Text>
                </Space>
              ),
            },
            {
              title: '校验状态',
              dataIndex: 'verifyStatus',
              width: 110,
              render: (value: string) => (
                <Tag color={VERIFY_COLORS[value]}>{VERIFY_LABELS[value] ?? value}</Tag>
              ),
            },
            { title: '登记人', dataIndex: 'createBy', width: 100 },
            { title: '登记时间', dataIndex: 'createTime', width: 170 },
            {
              title: '操作',
              key: 'action',
              width: 170,
              fixed: 'right',
              render: (_: unknown, record) => (
                <Space size={0}>
                  {access.canAlgoExecute ? (
                    <Button
                      type="link"
                      size="small"
                      onClick={() => setVerifyTarget(record)}
                    >
                      发起校验
                    </Button>
                  ) : null}
                  <Button type="link" size="small" onClick={() => setDetailTarget(record)}>
                    校验明细
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="登记算法包"
        open={registerOpen}
        onCancel={() => setRegisterOpen(false)}
        onOk={submitRegister}
        confirmLoading={submitting}
        width={760}
        destroyOnHidden
      >
        {formError ? (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 12 }}
            message={formError}
          />
        ) : null}
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="manifest 的 algo_code/version/kind 必须与所选模型一致；特征必须已在智慧运维登记并启用，数据集必须已冻结。"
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
          <Form.Item name="packageUri" label="包地址（可选，仅登记不落盘）">
            <Input placeholder="如 s3://internal/pkg/model-s05-1.2.0.tar.gz" />
          </Form.Item>
          <Form.Item
            name="manifest"
            label="manifest（JSON）"
            rules={[{ required: true, message: 'manifest 必填' }]}
          >
            <Input.TextArea
              rows={12}
              placeholder={MANIFEST_PLACEHOLDER}
              style={{ fontFamily: 'monospace', fontSize: 12 }}
            />
          </Form.Item>
          <Form.Item name="sbom" label="SBOM（JSON，可选）">
            <Input.TextArea
              rows={4}
              placeholder='{"components":[{"name":"numpy","version":"1.26.4","license":"BSD-3-Clause"}]}'
              style={{ fontFamily: 'monospace', fontSize: 12 }}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`发起校验：${verifyTarget?.packageNo ?? ''}`}
        open={Boolean(verifyTarget)}
        onCancel={() => setVerifyTarget(undefined)}
        onOk={runVerify}
        confirmLoading={verifying}
        okText="开始校验"
        width={520}
      >
        <Alert
          type="warning"
          showIcon
          message="校验项：manifest 结构与语义、依赖清单校验和、SBOM 完整性、运行时契约探活（5s 超时）。任一项未通过即置为校验失败。"
        />
      </Modal>

      <Modal
        title={`校验结果：${verifyResult?.packageNo ?? ''}`}
        open={Boolean(verifyResult)}
        onCancel={() => setVerifyResult(undefined)}
        footer={<Button onClick={() => setVerifyResult(undefined)}>关闭</Button>}
        width={640}
      >
        {verifyResult ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Tag color={VERIFY_COLORS[verifyResult.verifyStatus]}>
              {VERIFY_LABELS[verifyResult.verifyStatus] ?? verifyResult.verifyStatus}
            </Tag>
            {renderChecks({ verifiedAt: verifyResult.verifyTime, checks: verifyResult.checks })}
          </Space>
        ) : null}
      </Modal>

      <Modal
        title={`校验明细：${detailTarget?.packageNo ?? ''}`}
        open={Boolean(detailTarget)}
        onCancel={() => setDetailTarget(undefined)}
        footer={<Button onClick={() => setDetailTarget(undefined)}>关闭</Button>}
        width={680}
      >
        {detailTarget ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions column={2} size="small" bordered>
              <Descriptions.Item label="校验状态">
                <Tag color={VERIFY_COLORS[detailTarget.verifyStatus]}>
                  {VERIFY_LABELS[detailTarget.verifyStatus] ?? detailTarget.verifyStatus}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="校验时间">
                {detailTarget.verifyTime || '尚未校验'}
              </Descriptions.Item>
              <Descriptions.Item label="依赖校验和" span={2}>
                <Typography.Text code>
                  {detailTarget.requirementsChecksum || '未生成'}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="风险等级" span={2}>
                {detailTarget.manifest.riskLevel ?? '—'} · 执行模式{' '}
                {detailTarget.manifest.execMode || '—'}
              </Descriptions.Item>
            </Descriptions>
            {renderChecks(detailTarget.verifyDetail)}
          </Space>
        ) : null}
      </Modal>
    </PageContainer>
  );
};

export default AlgorithmPackagePage;
