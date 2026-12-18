import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Alert,
  Button,
  Card,
  Empty,
  Form,
  Input,
  Modal,
  Segmented,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import { Copy, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getAlgoAssets } from '@/services/algo/asset';
import { listExplains, submitExplain } from '@/services/algo/explains';
import type { AlgoAssetSummary, AlgoExplainRow } from '@/services/algo/types';

const DIRECTION_COLORS: Record<string, string> = { up: 'red', down: 'green', neutral: 'default' };
const DIRECTION_LABELS: Record<string, string> = { up: '↑ 提升', down: '↓ 降低', neutral: '— 中性' };

export default function AlgoExplainPage() {
  const access = useAccess();
  const canWrite = access.canAlgoWrite;

  const [assets, setAssets] = useState<AlgoAssetSummary[]>([]);
  const [selected, setSelected] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState<AlgoExplainRow[]>([]);
  const [riskLevel, setRiskLevel] = useState<number>(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [method, setMethod] = useState<'shap' | 'feature_importance' | 'rule_trace' | 'external'>('shap');
  const [topkInput, setTopkInput] = useState('');
  const [sampleRef, setSampleRef] = useState('');

  useEffect(() => {
    getAlgoAssets({ page: 1, pageSize: 200, includeDemo: 0 }).then((r) => {
      setAssets(r.list);
      const firstHigh = r.list.find((a) => a.riskLevel === 1);
      const first = firstHigh || r.list[0];
      if (first) {
        setSelected(first.algoCode);
        setRiskLevel(first.riskLevel);
      }
    });
  }, []);

  useEffect(() => {
    if (!selected) return;
    setLoading(true);
    listExplains(selected).then((r) => {
      setList(r.list);
      setRiskLevel(r.riskLevel);
    }).catch((err) => message.error(err.message)).finally(() => setLoading(false));
  }, [selected]);

  async function handleSubmit() {
    if (!selected) { message.warning('请选择算法'); return; }
    let parsed: unknown;
    try { parsed = JSON.parse(topkInput); } catch { message.error('topk JSON 解析失败'); return; }
    if (!Array.isArray(parsed)) { message.error('topk 必须是数组'); return; }
    try {
      await submitExplain({
        algoCode: selected,
        method,
        sampleRef: sampleRef || null,
        topk: parsed.map((t) => ({
          feature: t.feature,
          contribution: Number(t.contribution),
          direction: t.direction,
        })),
      }, `explain-${selected}-${Date.now()}`);
      message.success('归因已提交');
      setCreateOpen(false);
      setTopkInput('');
      setSampleRef('');
      setMethod('shap');
      listExplains(selected).then((r) => setList(r.list));
    } catch (err) {
      message.error((err as Error).message);
    }
  }

  return (
    <PageContainer
      header={{ title: '可解释归因', breadcrumb: undefined }}
      extra={[
        <Button key="refresh" icon={<RefreshCw size={16} />} onClick={() => listExplains(selected).then((r) => setList(r.list))}>刷新</Button>,
        <Button key="new" type="primary" icon={<Sparkles size={16} />} disabled={!canWrite} onClick={() => setCreateOpen(true)}>提交归因</Button>,
      ]}
    >
      <Card size="small" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
          <Typography.Text strong style={{ whiteSpace: 'nowrap', lineHeight: '32px' }}>算法:</Typography.Text>
          <div style={{ flex: 1, minWidth: 0, overflowX: 'auto' }}>
            <Segmented
              value={selected}
              onChange={(v) => setSelected(v as string)}
              options={assets.map((a) => ({
                value: a.algoCode,
                label: (
                  <Space size={4}>
                    <span>{a.modelName}</span>
                    <Tag color={a.riskLevel === 1 ? 'red' : a.riskLevel === 2 ? 'orange' : 'default'} style={{ marginInlineStart: 4 }}>
                      R{a.riskLevel}
                    </Tag>
                  </Space>
                ),
              }))}
            />
          </div>
        </div>
        {riskLevel === 1 && (
          <Alert
            type="warning"
            showIcon
            message="该算法为一级风险，未提交归因将无法提升为全量"
            style={{ marginTop: 12 }}
          />
        )}
      </Card>

      {list.length === 0 ? (
        <Empty description="该算法暂无归因留存；点击右上角“提交归因”进行创建" />
      ) : (
        <Table<AlgoExplainRow>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={list}
          pagination={{ pageSize: 5 }}
          expandable={{
            expandedRowRender: (row) => (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  checksum: <Typography.Text code copyable>{row.checksum}</Typography.Text>
                  {row.sampleRef && <Typography.Text style={{ marginInlineStart: 16 }}>sample_ref: <code>{row.sampleRef}</code></Typography.Text>}
                </Typography.Text>
                <Table
                  size="small"
                  pagination={false}
                  rowKey="feature"
                  dataSource={row.topk || []}
                  columns={[
                    { title: '特征', dataIndex: 'feature' },
                    {
                      title: '贡献度',
                      dataIndex: 'contribution',
                      render: (v: number) => v.toFixed(4),
                    },
                    {
                      title: '方向',
                      dataIndex: 'direction',
                      render: (d: string) => (
                        <Tag color={DIRECTION_COLORS[d]}>{DIRECTION_LABELS[d] || d}</Tag>
                      ),
                    },
                  ]}
                />
              </Space>
            ),
          }}
          columns={[
            { title: '方法', dataIndex: 'method', width: 140 },
            { title: '样本', dataIndex: 'sampleRef', width: 180, render: (v) => v || <Typography.Text type="secondary">—</Typography.Text> },
            {
              title: 'Top-N 规模',
              width: 120,
              render: (_, r) => `${r.topk?.length || 0} 项`,
            },
            { title: '归因时间', dataIndex: 'explainTime', width: 180 },
            { title: '提交人', dataIndex: 'createBy', width: 120 },
            {
              title: 'checksum',
              render: (_, r) => (
                <Space size={4}>
                  <Typography.Text code ellipsis style={{ maxWidth: 180 }}>{r.checksum}</Typography.Text>
                  <Button size="small" type="text" icon={<Copy size={14} />} onClick={() => navigator.clipboard.writeText(r.checksum)} />
                </Space>
              ),
            },
          ]}
        />
      )}

      {/* 提交 Modal */}
      <Modal
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        onOk={handleSubmit}
        title={`提交归因 · ${selected}`}
        width={720}
        destroyOnClose
        okButtonProps={{ disabled: !canWrite }}
      >
        <Form layout="vertical">
          <Form.Item label="归因方法" required>
            <Segmented
              block
              value={method}
              onChange={(v) => setMethod(v as typeof method)}
              options={[
                { label: 'SHAP', value: 'shap' },
                { label: '特征重要性', value: 'feature_importance' },
                { label: '规则溯源', value: 'rule_trace' },
                { label: '外部平台', value: 'external' },
              ]}
            />
          </Form.Item>
          <Form.Item label="样本引用（可选）" extra="如 dataset_id:sample_key 或线上请求 ID">
            <Input value={sampleRef} maxLength={128} onChange={(e) => setSampleRef(e.target.value)} placeholder="留空表示通用归因" />
          </Form.Item>
          <Form.Item
            label="Top-N 特征贡献（JSON）"
            required
            extra="数组，每项 {feature, contribution, direction}；按 contribution 绝对值降序排列"
          >
            <Input.TextArea
              rows={10}
              value={topkInput}
              onChange={(e) => setTopkInput(e.target.value)}
              placeholder={JSON.stringify([
                { feature: 'cpu', contribution: 0.45, direction: 'up' },
                { feature: 'mem', contribution: 0.22, direction: 'up' },
                { feature: 'disk', contribution: -0.12, direction: 'down' },
              ], null, 2)}
            />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
}
