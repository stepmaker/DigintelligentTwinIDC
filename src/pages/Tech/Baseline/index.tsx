/**
 * T4 基线中心：基线列表（纳管预检硬阻断）/ 基线矩阵（环境×资产偏离）/ 变更单（审批+执行）
 */
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  message,
} from 'antd';
import { useAccess } from '@umijs/max';
import { useEffect, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import {
  createBaseline,
  ENVIRONMENT_OPTIONS,
  environmentLabel,
  fetchBaselines,
  precheckBaseline,
} from '@/services/tech/scans';
import type { TechBaseline, TechBaselineBlocker, TechBaselinePrecheck } from '@/services/tech/types';
import ChangeTab from './ChangeTab';
import MatrixTab from './MatrixTab';

const BLOCKER_LABEL: Record<string, string> = {
  'BASELINE-HIGH-VULN': '高危未闭环漏洞',
  'BASELINE-DENY-LICENSE': 'deny 许可证',
  'BASELINE-EOL': '版本 EOL',
  'BASELINE-MISSING-ARTIFACT': '缺制品摘要',
};

function BaselineListTab() {
  const access = useAccess();
  const canWrite = Boolean(access?.canTechWrite);
  const [list, setList] = useState<TechBaseline[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [precheckResult, setPrecheckResult] = useState<TechBaselinePrecheck | null>(null);
  const [lastError, setLastError] = useState<{ message: string; blockers?: TechBaselineBlocker[] } | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchBaselines({ pageSize: 100 });
      setList(Array.isArray(data?.list) ? data.list : []);
    } catch (err) {
      message.error((err as Error).message || '加载基线失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const buildPayload = () => {
    const values = form.getFieldsValue();
    return {
      environment: values.environment,
      assetId: Number(values.assetId),
      baselineVersion: String(values.baselineVersion),
      changeNo: values.changeNo,
      enforced: values.enforced !== false,
    };
  };

  const doPrecheck = async () => {
    try {
      await form.validateFields();
      const result = await precheckBaseline(buildPayload());
      setPrecheckResult(result);
      setLastError(null);
    } catch (err) {
      message.error((err as Error).message || '预检失败');
    }
  };

  const doCreate = async () => {
    try {
      await form.validateFields();
      setSubmitting(true);
      setLastError(null);
      const result = await createBaseline(buildPayload());
      message.success(result.note || '纳管成功');
      setOpen(false);
      form.resetFields();
      setPrecheckResult(null);
      load();
    } catch (err) {
      // 后端硬阻断返回 TECH-4092，err.message 已拼接；details.blockers 在响应里
      const e = err as { message?: string; details?: { blockers?: TechBaselineBlocker[] } };
      setLastError({
        message: e.message || '纳管失败',
        blockers: e.details?.blockers,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const renderBlockers = (blockers: TechBaselineBlocker[]) => (
    <div style={{ marginBottom: 12 }}>
      {blockers.map((b, idx) => (
        <Alert
          key={`${b.code}-${idx}`}
          type="error"
          showIcon
          style={{ marginBottom: 8 }}
          message={
            <Space>
              <Tag color="red">{BLOCKER_LABEL[b.code] || b.code}</Tag>
              <span>{b.message}</span>
            </Space>
          }
          description={
            <div>
              {b.fixSuggestion && <div>处置入口：{b.fixSuggestion}</div>}
              {b.waived ? <div>已有 {b.waived} 项被生效例外豁免</div> : null}
            </div>
          }
        />
      ))}
    </div>
  );

  return (
    <>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Space>
          {canWrite && (
            <Button type="primary" onClick={() => { setOpen(true); setPrecheckResult(null); setLastError(null); }}>
              纳管基线
            </Button>
          )}
          <Button onClick={load}>刷新</Button>
        </Space>
      </Card>

      <Table<TechBaseline>
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={list}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        columns={[
          { title: '环境', dataIndex: 'environment', width: 90,
            render: (v) => <Tag color={v === 'prod' ? 'red' : v === 'staging' ? 'orange' : 'blue'}>{environmentLabel(v)}</Tag> },
          { title: '资产编码', dataIndex: 'assetCode', width: 140 },
          { title: '资产名称', dataIndex: 'assetName', ellipsis: true },
          { title: '基线版本', dataIndex: 'baselineVersion', width: 140 },
          { title: '强制', dataIndex: 'enforced', width: 80, render: (v) => (v ? <Tag color="red">强制</Tag> : <Tag>建议</Tag>) },
          { title: '变更单', dataIndex: 'changeNo', width: 140 },
          { title: '生效时间', dataIndex: 'effectiveFrom', width: 170 },
          { title: '创建人', dataIndex: 'createBy', width: 100 },
        ]}
      />

      <Modal
        title="纳管基线"
        open={open}
        onCancel={() => setOpen(false)}
        width={640}
        footer={[
          <Button key="precheck" onClick={doPrecheck}>预检</Button>,
          <Button key="submit" type="primary" loading={submitting} onClick={doCreate}>提交纳管</Button>,
        ]}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="environment" label="环境" rules={[{ required: true }]} initialValue="prod">
            <Select options={ENVIRONMENT_OPTIONS} />
          </Form.Item>
          <Form.Item name="assetId" label="资产 ID" rules={[{ required: true }]}>
            <InputNumber style={{ width: '100%' }} placeholder="技术资产 ID" min={1} />
          </Form.Item>
          <Form.Item name="baselineVersion" label="基线版本" rules={[{ required: true }]}>
            <Input placeholder="如 1.0.0" />
          </Form.Item>
          <Form.Item name="changeNo" label="变更单号（留痕）">
            <Input placeholder="如 CHG-2026-001" />
          </Form.Item>
          <Form.Item name="enforced" label="强制基线" valuePropName="checked" initialValue>
            <Switch />
          </Form.Item>
        </Form>

        {precheckResult && (
          <div style={{ marginTop: 8 }}>
            {precheckResult.pass ? (
              <Alert type="success" showIcon message="预检通过：无硬阻断项，可提交纳管" />
            ) : (
              <>
                <Alert type="error" showIcon message={`预检未通过：${precheckResult.blockers.length} 项硬阻断`} style={{ marginBottom: 8 }} />
                {renderBlockers(precheckResult.blockers)}
              </>
            )}
          </div>
        )}

        {lastError && (
          <div style={{ marginTop: 8 }}>
            <Alert type="error" showIcon message={lastError.message} style={{ marginBottom: 8 }} />
            {lastError.blockers && renderBlockers(lastError.blockers)}
          </div>
        )}
      </Modal>
    </>
  );
}

export default function TechBaselinePage() {
  useGovernanceIdentity();

  return (
    <PageContainer subTitle="预检阻断、环境×资产偏离矩阵、变更审批与执行">
      <Tabs
        items={[
          { key: 'list', label: '基线列表', children: <BaselineListTab /> },
          { key: 'matrix', label: '基线矩阵', children: <MatrixTab /> },
          { key: 'changes', label: '变更单', children: <ChangeTab /> },
        ]}
      />
    </PageContainer>
  );
}
