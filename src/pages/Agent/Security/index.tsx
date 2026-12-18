/**
 * AI 智能体 · 安全与审计（完整版）
 *
 * Tab1 版本台账：algo-assets CRUD + 批量导入导出
 * Tab2 自身监控：阈值 CRUD + 告警列表
 * Tab3 审计日志：查询 + 详情抽屉 + 导出
 */
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert, Button, Card, Col, Descriptions, Drawer, Form, Input, InputNumber,
  Modal, Popconfirm, Row, Select, Space, Spin, Table, Tabs, Tag, Typography,
  Upload, message,
} from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import { useEffect, useState } from 'react';
import {
  getAlgoAssets, createAlgoAsset, updateAlgoAsset, deleteAlgoAsset,
  importAlgoAssets, getAlgoAssetsExportUrl,
  getSelfThresholds, updateSelfThreshold,
  getSelfAlerts, deleteSelfAlert,
  getAuditLogs, getAuditLogDetail, getAuditLogsExportUrl,
  type AlgoAsset, type SelfThreshold, type SelfAlert, type AuditLog,
} from '@/services/agent';
import { GATEWAYS, RISK_MATRIX } from '../data';

// --- 工具：读 JSON 文件 ---
const readJsonFile = (file: File): Promise<any> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => { try { resolve(JSON.parse(reader.result as string)); } catch (err) { reject(new Error('JSON 解析失败: ' + (err as Error).message)); } };
  reader.onerror = () => reject(new Error('文件读取失败'));
  reader.readAsText(file);
});

const riskLabel: Record<number, { text: string; color: string }> = {
  1: { text: '低', color: 'green' },
  2: { text: '中', color: 'blue' },
  3: { text: '较高', color: 'orange' },
  4: { text: '高危', color: 'red' },
};
const verdictLabel: Record<string, { text: string; color: string }> = {
  allow: { text: '放行', color: 'green' },
  block: { text: '拦截', color: 'red' },
  require_approval: { text: '需审批', color: 'orange' },
};
const alertLevelColor: Record<string, string> = { info: 'blue', warning: 'gold', critical: 'red' };
const assetTypeColor: Record<string, string> = { skill: 'geekblue', prompt: 'purple', model: 'cyan', rule: 'volcano' };
const lifecycleColor: Record<string, string> = { draft: 'default', testing: 'processing', published: 'success', deprecated: 'default' };

export default function AgentSecurity() {
  // ============ Tab1 版本台账 ============
  const [assets, setAssets] = useState<AlgoAsset[]>([]);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [assetEditOpen, setAssetEditOpen] = useState(false);
  const [assetEditing, setAssetEditing] = useState<AlgoAsset | null>(null);
  const [assetForm] = Form.useForm();
  const [assetSaving, setAssetSaving] = useState(false);

  const fetchAssets = async () => {
    setAssetsLoading(true);
    try { const r = await getAlgoAssets(); setAssets(r?.list || []); }
    catch (e) { message.error('加载版本台账失败: ' + (e as Error).message); }
    finally { setAssetsLoading(false); }
  };
  useEffect(() => { fetchAssets(); }, []);

  const openAssetCreate = () => {
    setAssetEditing(null); assetForm.resetFields();
    assetForm.setFieldsValue({ asset_type: 'skill', lifecycle_status: 'draft', risk_level: 2, gate_passed: false, version: 'v1.0' });
    setAssetEditOpen(true);
  };
  const openAssetEdit = (a: AlgoAsset) => {
    setAssetEditing(a);
    assetForm.setFieldsValue({ ...a, gate_passed: !!a.gate_passed });
    setAssetEditOpen(true);
  };
  const handleAssetSave = async () => {
    setAssetSaving(true);
    try {
      const v = await assetForm.validateFields();
      v.gate_passed = v.gate_passed ? 1 : 0;
      if (assetEditing) {
        await updateAlgoAsset(assetEditing.asset_code, v); message.success('更新成功');
      } else {
        await createAlgoAsset(v); message.success('新增成功');
      }
      setAssetEditOpen(false); await fetchAssets();
    } catch (e) {
      const msg = (e as any)?.errorFields ? '请检查表单填写' : ((e as Error).message || '保存失败');
      message.error(msg);
    } finally { setAssetSaving(false); }
  };

  // ============ Tab2 自身监控 ============
  const [thresholds, setThresholds] = useState<SelfThreshold[]>([]);
  const [thresholdLoading, setThresholdLoading] = useState(false);
  const [thresholdEditOpen, setThresholdEditOpen] = useState(false);
  const [thresholdEditing, setThresholdEditing] = useState<SelfThreshold | null>(null);
  const [thresholdEditOpenValue, setThresholdEditOpenValue] = useState(false);
  const [thresholdValueForm] = Form.useForm();

  const [alerts, setAlerts] = useState<SelfAlert[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(false);

  const fetchThresholds = async () => {
    setThresholdLoading(true);
    try { const r = await getSelfThresholds(); setThresholds(r?.list || []); }
    catch (e) { message.error('加载阈值失败: ' + (e as Error).message); }
    finally { setThresholdLoading(false); }
  };
  const fetchAlerts = async () => {
    setAlertsLoading(true);
    try { const r = await getSelfAlerts(); setAlerts(r?.list || []); }
    catch (e) { message.error('加载告警失败: ' + (e as Error).message); }
    finally { setAlertsLoading(false); }
  };
  useEffect(() => { fetchThresholds(); fetchAlerts(); }, []);

  const openThresholdEdit = (t: SelfThreshold) => {
    setThresholdEditing(t); thresholdValueForm.setFieldsValue({ value: t.current });
    setThresholdEditOpenValue(true);
  };
  const handleThresholdSave = async () => {
    if (!thresholdEditing) return;
    try {
      const v = await thresholdValueForm.validateFields();
      await updateSelfThreshold(thresholdEditing.code, Number(v.value));
      message.success('阈值已更新');
      setThresholdEditOpenValue(false);
      await fetchThresholds();
    } catch (e) {
      const msg = (e as any)?.errorFields ? '请检查数值' : ((e as Error).message || '更新失败');
      message.error(msg);
    }
  };

  // ============ Tab3 审计日志 ============
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditDetailOpen, setAuditDetailOpen] = useState(false);
  const [auditDetail, setAuditDetail] = useState<AuditLog | null>(null);
  const [auditDetailLoading, setAuditDetailLoading] = useState(false);
  const [auditFilter, setAuditFilter] = useState<{ action?: string; verdict?: string; risk_level?: number }>({});

  const fetchAuditLogs = async (params?: any) => {
    setAuditLoading(true);
    try {
      const r = await getAuditLogs({ ...auditFilter, ...params });
      setAuditLogs(r?.list || []);
    } catch (e) { message.error('加载审计日志失败: ' + (e as Error).message); }
    finally { setAuditLoading(false); }
  };
  useEffect(() => { fetchAuditLogs(); }, []);

  const openAuditDetail = async (item: AuditLog) => {
    setAuditDetailOpen(true); setAuditDetailLoading(true); setAuditDetail(null);
    try { const r = await getAuditLogDetail(item.trace_id); setAuditDetail(r); }
    catch (e) { message.error((e as Error).message || '加载失败'); }
    finally { setAuditDetailLoading(false); }
  };

  return (
    <PageContainer header={{ title: '安全与审计', subTitle: '网关、分级审批、版本台账与全链路留痕' }}>
      {/* 顶部原有静态卡片，保留作为概览 */}
      <Alert
        type="info"
        showIcon
        message="Agent 安全模块已就绪"
        description="工具安全网关、模型调度网关、评估上报网关与向量检索网关的版本台账、自身监控阈值与审计日志已接入。"
        style={{ marginBottom: 16 }}
      />

      <Tabs
        items={[
          // ============ Tab 1: 版本台账 ============
          {
            key: 'assets',
            label: '📦 版本台账',
            children: (
              <>
                <Card
                  title="算法/提示词/技能资产台账"
                  size="small"
                  extra={
                    <Space>
                      <Upload
                        showUploadList={false}
                        beforeUpload={async (f) => {
                          try {
                            const json = await readJsonFile(f);
                            const arr = (json.list || json.assets || [json]).filter(Boolean);
                            if (!arr.length) { message.error('JSON 里没找到 list/assets'); return false; }
                            const r = await importAlgoAssets(arr);
                            message.success(`批量导入：${r.imported}/${r.total}（跳过 ${r.skipped} 重复）`);
                            await fetchAssets();
                          } catch (e) { message.error((e as Error).message || '导入失败'); }
                          return false;
                        }}
                      >
                        <Button size="small" icon={<InboxOutlined />}>📥 批量导入</Button>
                      </Upload>
                      <Button size="small" onClick={() => window.open(getAlgoAssetsExportUrl(), '_blank')}>📤 导出</Button>
                      <Button size="small" onClick={openAssetCreate} type="primary">+ 新增资产</Button>
                    </Space>
                  }
                >
                  <Spin spinning={assetsLoading}>
                    <Table
                      rowKey="asset_code"
                      size="small"
                      dataSource={assets}
                      pagination={false}
                      columns={[
                        { title: '资产编码', dataIndex: 'asset_code', width: 220 },
                        { title: '名称', dataIndex: 'asset_name', width: 200 },
                        {
                          title: '类型', dataIndex: 'asset_type', width: 90,
                          render: (v: string) => <Tag color={assetTypeColor[v] || 'default'}>{v}</Tag>,
                        },
                        { title: '版本', dataIndex: 'version', width: 100 },
                        {
                          title: '生命周期', dataIndex: 'lifecycle_status', width: 100,
                          render: (v: string) => <Tag color={lifecycleColor[v] || 'default'}>{v}</Tag>,
                        },
                        {
                          title: '风险等级', dataIndex: 'risk_level', width: 110,
                          render: (v: number) => { const r = riskLabel[v]; return r ? <Tag color={r.color}>{r.text} ({v})</Tag> : v; },
                        },
                        {
                          title: '网关准入', dataIndex: 'gate_passed', width: 100,
                          render: (v: number) => v ? <Tag color="success">已通过</Tag> : <Tag color="default">未通过</Tag>,
                        },
                        { title: '创建时间', dataIndex: 'create_time', width: 170 },
                        {
                          title: '操作', width: 150,
                          render: (_v: unknown, a: AlgoAsset) => (
                            <Space>
                              <Button size="small" type="link" onClick={() => openAssetEdit(a)}>编辑</Button>
                              <Popconfirm
                                title={`删除 ${a.asset_name}?`}
                                okText="删除" okButtonProps={{ danger: true }} cancelText="取消"
                                onConfirm={async () => { await deleteAlgoAsset(a.asset_code); message.success('已删除'); await fetchAssets(); }}
                              >
                                <Button size="small" type="link" danger>删除</Button>
                              </Popconfirm>
                            </Space>
                          ),
                        },
                      ]}
                    />
                  </Spin>
                </Card>
              </>
            ),
          },

          // ============ Tab 2: 自身监控 ============
          {
            key: 'monitor',
            label: '📊 自身监控',
            children: (
              <>
                <Row gutter={16}>
                  <Col xs={24} lg={14}>
                    <Card
                      title="监控阈值配置"
                      size="small"
                      extra={<Button size="small" onClick={fetchThresholds} loading={thresholdLoading}>刷新</Button>}
                    >
                      <Spin spinning={thresholdLoading}>
                        <Table
                          rowKey="code"
                          size="small"
                          pagination={false}
                          dataSource={thresholds}
                          columns={[
                            { title: '编码', dataIndex: 'code', width: 220 },
                            { title: '名称', dataIndex: 'name', width: 180 },
                            {
                              title: '当前值', width: 160,
                              render: (_v: unknown, t: SelfThreshold) => (
                                <Space>
                                  <Typography.Text strong>{t.current} {t.unit}</Typography.Text>
                                  <Button size="small" type="link" onClick={() => openThresholdEdit(t)}>调整</Button>
                                </Space>
                              ),
                            },
                            { title: '备注', dataIndex: 'remark' },
                          ]}
                        />
                      </Spin>
                    </Card>
                  </Col>
                  <Col xs={24} lg={10}>
                    <Card
                      title={`自身告警（${alerts.length}）`}
                      size="small"
                      extra={<Button size="small" onClick={fetchAlerts} loading={alertsLoading}>刷新</Button>}
                    >
                      <Spin spinning={alertsLoading}>
                        {alerts.length === 0 ? (
                          <Typography.Text type="secondary">暂无告警 ✅</Typography.Text>
                        ) : (
                          <Table
                            rowKey="id"
                            size="small"
                            pagination={{ pageSize: 5 }}
                            dataSource={alerts}
                            locale={{ emptyText: '暂无告警' }}
                            columns={[
                              {
                                title: '级别', dataIndex: 'level', width: 80,
                                render: (v: string) => <Tag color={alertLevelColor[v] || 'default'}>{v}</Tag>,
                              },
                              { title: '指标', dataIndex: 'metric', width: 160 },
                              {
                                title: '数值', width: 140,
                                render: (_v: unknown, a: SelfAlert) => <span style={{ color: alertLevelColor[a.level], fontWeight: 500 }}>{a.value}{a.metric.includes('ms') ? 'ms' : a.metric.includes('cost') ? '元' : ''} / 阈值 {a.threshold}</span>,
                              },
                              { title: '时间', dataIndex: 'time', width: 160 },
                              {
                                title: '操作', width: 80,
                                render: (_v: unknown, a: SelfAlert) => (
                                  <Popconfirm
                                    title="确认清除该告警?" okText="清除" okButtonProps={{ danger: true }} cancelText="取消"
                                    onConfirm={async () => { await deleteSelfAlert(a.id); message.success('已清除'); await fetchAlerts(); }}
                                  >
                                    <Button size="small" type="link" danger>清除</Button>
                                  </Popconfirm>
                                ),
                              },
                            ]}
                          />
                        )}
                      </Spin>
                    </Card>
                  </Col>
                </Row>
              </>
            ),
          },

          // ============ Tab 3: 审计日志 ============
          {
            key: 'audit',
            label: '📝 审计日志',
            children: (
              <Card
                title="Agent 全链路审计日志"
                size="small"
                extra={
                  <Space>
                    <Select
                      allowClear
                      placeholder="动作筛选"
                      style={{ width: 130 }}
                      options={[
                        { value: 'tool_call', label: 'tool_call 工具调用' },
                        { value: 'model_pick', label: 'model_pick 模型选择' },
                        { value: 'prompt_render', label: 'prompt_render 渲染提示词' },
                        { value: 'skill_execute', label: 'skill_execute 执行技能' },
                        { value: 'output_final', label: 'output_final 最终输出' },
                        { value: 'model_switch', label: 'model_switch 模型降级' },
                      ]}
                      onChange={(v) => { setAuditFilter((f) => ({ ...f, action: v || undefined })); fetchAuditLogs({ action: v || undefined }); }}
                    />
                    <Select
                      allowClear
                      placeholder="裁决"
                      style={{ width: 120 }}
                      options={[
                        { value: 'allow', label: '放行' },
                        { value: 'block', label: '拦截' },
                        { value: 'require_approval', label: '需审批' },
                      ]}
                      onChange={(v) => { setAuditFilter((f) => ({ ...f, verdict: v || undefined })); fetchAuditLogs({ verdict: v || undefined }); }}
                    />
                    <Select
                      allowClear
                      placeholder="风险等级"
                      style={{ width: 120 }}
                      options={[1, 2, 3, 4].map((n) => ({ value: n, label: `风险 ${n}` }))}
                      onChange={(v) => { setAuditFilter((f) => ({ ...f, risk_level: v || undefined })); fetchAuditLogs({ risk_level: v || undefined }); }}
                    />
                    <Button size="small" onClick={() => { setAuditFilter({}); fetchAuditLogs({}); }}>重置</Button>
                    <Button size="small" onClick={() => window.open(getAuditLogsExportUrl(), '_blank')}>📤 导出 JSON</Button>
                  </Space>
                }
              >
                <Spin spinning={auditLoading}>
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={{ pageSize: 15 }}
                    locale={{ emptyText: '暂无审计日志' }}
                    dataSource={auditLogs}
                    columns={[
                      { title: 'Trace ID', dataIndex: 'trace_id', width: 130, render: (v: string) => <Typography.Text copyable code>{v}</Typography.Text> },
                      { title: 'Session', dataIndex: 'session_id', width: 80 },
                      { title: '动作', dataIndex: 'action', width: 130 },
                      { title: '目标', dataIndex: 'target', width: 180 },
                      { title: '用户', dataIndex: 'user', width: 90 },
                      {
                        title: '风险', dataIndex: 'risk_level', width: 80,
                        render: (v: number) => { const r = riskLabel[v]; return r ? <Tag color={r.color}>{v}</Tag> : v; },
                      },
                      {
                        title: '裁决', dataIndex: 'verdict', width: 100,
                        render: (v: string) => { const r = verdictLabel[v]; return r ? <Tag color={r.color}>{r.text}</Tag> : v; },
                      },
                      { title: '耗时(ms)', dataIndex: 'cost_ms', width: 90 },
                      { title: '时间', dataIndex: 'created_at', width: 170 },
                      {
                        title: '操作', width: 80,
                        render: (_v: unknown, a: AuditLog) => (
                          <Button size="small" type="link" onClick={() => openAuditDetail(a)}>🔍 详情</Button>
                        ),
                      },
                    ]}
                  />
                </Spin>
              </Card>
            ),
          },
        ]}
      />

      {/* ============ 原有静态概览（保留底部） ============ */}
      <Card title="四类能力支撑网关" style={{ marginTop: 16, marginBottom: 16 }} size="small">
        <Row gutter={[16, 16]}>
          {GATEWAYS.map((g) => (
            <Col span={6} key={g.key}>
              <Card size="small" title={g.name} extra={<Tag color="success">已接入</Tag>}>
                <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>{g.duty}</Typography.Paragraph>
              </Card>
            </Col>
          ))}
        </Row>
      </Card>

      <Row gutter={16}>
        <Col span={13}>
          <Card title="分级风险处置矩阵" size="small">
            <Table
              rowKey="key" size="small" pagination={false}
              dataSource={RISK_MATRIX}
              columns={[
                { title: '等级', dataIndex: 'level', width: 100 },
                { title: '处置动作', dataIndex: 'action' },
                { title: '审批要求', dataIndex: 'approve', width: 150 },
                { title: '自动执行', dataIndex: 'auto', width: 100 },
              ]}
            />
          </Card>
        </Col>
        <Col span={11}>
          <Card title="审计上报字段（已全部接入）" size="small">
            <Descriptions column={1} size="small" bordered>
              {['任务 ID', '告警原文', 'Agent 流转链路', '模型版本', '推理结果', '工具调用入参 / 出参', '人工复核结果', '时延', '置信度'].map((f) => (
                <Descriptions.Item key={f} label={f}><Tag color="success">已接入</Tag></Descriptions.Item>
              ))}
            </Descriptions>
          </Card>
        </Col>
      </Row>

      {/* ============ 弹窗组 ============ */}
      {/* Algo Asset 编辑 Modal */}
      <Modal
        title={assetEditing ? `编辑 ${assetEditing.asset_code}` : '新增资产'}
        open={assetEditOpen}
        onCancel={() => setAssetEditOpen(false)}
        onOk={handleAssetSave}
        confirmLoading={assetSaving}
        okText="保存" cancelText="取消" width={600}
      >
        <Form form={assetForm} layout="vertical" style={{ marginTop: 8 }}>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="asset_code" label="资产编码" rules={[{ required: true, message: '必填' }]} disabled={!!assetEditing}>
                <Input placeholder="格式如 skill_reasoning 或 model_qwen2_7b" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="asset_name" label="资产名称" rules={[{ required: true, message: '必填' }]}>
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="asset_type" label="类型" rules={[{ required: true, message: '必填' }]}>
                <Select options={['skill', 'prompt', 'model', 'rule'].map((s) => ({ value: s, label: s }))} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="version" label="版本号">
                <Input placeholder="v1.0" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="lifecycle_status" label="生命周期">
                <Select options={['draft', 'testing', 'published', 'deprecated'].map((s) => ({ value: s, label: s }))} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="risk_level" label="风险等级">
                <InputNumber min={1} max={4} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="gate_passed" label="网关准入" valuePropName="checked">
                <Select options={[{ value: true, label: '已通过' }, { value: false, label: '未通过' }]} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* 阈值调整 Modal */}
      <Modal
        title={thresholdEditing ? `调整阈值：${thresholdEditing.name}` : '调整阈值'}
        open={thresholdEditOpenValue}
        onCancel={() => setThresholdEditOpenValue(false)}
        onOk={handleThresholdSave}
        okText="保存" cancelText="取消" width={420}
      >
        <Form form={thresholdValueForm} layout="vertical" style={{ marginTop: 8 }}>
          <Form.Item name="value" label={`当前值（${thresholdEditing?.unit || ''}）`} rules={[{ required: true, message: '请输入数值' }]}>
            <InputNumber style={{ width: '100%' }} precision={2} />
          </Form.Item>
          <Typography.Text type="secondary">{thresholdEditing?.remark}</Typography.Text>
        </Form>
      </Modal>

      {/* 审计日志详情 Drawer */}
      <Drawer
        title={auditDetail ? `审计详情 · ${auditDetail.trace_id}` : '审计详情'}
        open={auditDetailOpen}
        onClose={() => setAuditDetailOpen(false)}
        width={560}
      >
        <Spin spinning={auditDetailLoading}>
          {auditDetail && (
            <Space direction="vertical" style={{ width: '100%' }} size={12}>
              <Descriptions column={1} bordered size="small">
                <Descriptions.Item label="Trace ID"><Typography.Text copyable code>{auditDetail.trace_id}</Typography.Text></Descriptions.Item>
                <Descriptions.Item label="Session ID">{auditDetail.session_id}</Descriptions.Item>
                <Descriptions.Item label="动作">{auditDetail.action}</Descriptions.Item>
                <Descriptions.Item label="目标">{auditDetail.target}</Descriptions.Item>
                <Descriptions.Item label="触发用户">{auditDetail.user}</Descriptions.Item>
                <Descriptions.Item label="风险等级">{riskLabel[auditDetail.risk_level]?.text || '-'} ({auditDetail.risk_level})</Descriptions.Item>
                <Descriptions.Item label="裁决">{verdictLabel[auditDetail.verdict]?.text || auditDetail.verdict}</Descriptions.Item>
                <Descriptions.Item label="耗时">{auditDetail.cost_ms} ms</Descriptions.Item>
                <Descriptions.Item label="时间">{auditDetail.created_at}</Descriptions.Item>
              </Descriptions>
              {auditDetail.detail && (
                <Card size="small" title="详细上下文">
                  <pre style={{ fontSize: 12, maxHeight: 300, overflow: 'auto', background: '#f5f5f5', padding: 8, borderRadius: 4, margin: 0 }}>
                    {JSON.stringify(auditDetail.detail, null, 2)}
                  </pre>
                </Card>
              )}
            </Space>
          )}
        </Spin>
      </Drawer>
    </PageContainer>
  );
}
