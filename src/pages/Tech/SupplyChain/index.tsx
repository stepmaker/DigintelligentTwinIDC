/**
 * T3 供应链：扫描导入 / 漏洞处置 / 许可证策略 / 例外管理
 * viewer 只读：canTechWrite 控制所有写按钮与导入入口。
 */
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  DatePicker,
  Descriptions,
  Drawer,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Upload,
  message,
} from 'antd';
import { useAccess } from '@umijs/max';
import { useEffect, useState } from 'react';
import dayjs from 'dayjs';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { getRoleCode } from '@/hooks/usePermission';
import TechExportButton from '../TechExportButton';
import {
  approveException,
  computeScanChecksum,
  createException,
  createLicenseRule,
  exceptionStatusColor,
  EXCEPTION_SCOPE_OPTIONS,
  EXCEPTION_STATUS_OPTIONS,
  fetchExceptions,
  fetchLicenseRules,
  fetchScan,
  fetchScans,
  fetchVulnerabilities,
  handleVulnerability,
  importScan,
  LICENSE_POLICY_OPTIONS,
  LICENSE_TRANSMISSION_OPTIONS,
  licensePolicyColor,
  licensePolicyLabel,
  revokeException,
  SCAN_TARGET_TYPES,
  SEVERITY_OPTIONS,
  severityColor,
  severityLabel,
  updateLicenseRule,
  VULN_STATUS_OPTIONS,
  vulnStatusLabel,
} from '@/services/tech/scans';
import type {
  TechException,
  TechLicenseRule,
  TechScanDetail,
  TechScanListItem,
  TechVulnerability,
} from '@/services/tech/types';

const { TextArea } = Input;

function safeParse(text: string): { ok: boolean; data?: Record<string, unknown>; error?: string } {
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object' && !Array.isArray(data)) return { ok: true, data };
    return { ok: false, error: 'JSON 必须是对象' };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export default function TechSupplyChainPage() {
  useGovernanceIdentity();
  const access = useAccess();
  const canWrite = Boolean(access?.canTechWrite);

  const [activeTab, setActiveTab] = useState('scans');

  return (
    <PageContainer
      subTitle="扫描批次、漏洞处置、许可证策略与例外"
    >
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          { key: 'scans', label: '扫描批次', children: <ScansTab canWrite={canWrite} refreshKey={activeTab} /> },
          { key: 'vulns', label: '漏洞处置', children: <VulnsTab canWrite={canWrite} /> },
          { key: 'licenses', label: '许可证策略', children: <LicensesTab canWrite={canWrite} /> },
          { key: 'exceptions', label: '例外管理', children: <ExceptionsTab canWrite={canWrite} /> },
        ]}
      />
    </PageContainer>
  );
}

/* ----------------------------- 扫描批次 ----------------------------- */

function ScansTab({ canWrite, refreshKey }: { canWrite: boolean; refreshKey: string }) {
  const [list, setList] = useState<TechScanListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importJson, setImportJson] = useState('');
  const [importing, setImporting] = useState(false);
  const [detail, setDetail] = useState<TechScanDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchScans({ keyword: keyword || undefined, pageSize: 50 });
      setList(Array.isArray(data?.list) ? data.list : []);
    } catch (err) {
      message.error((err as Error).message || '加载扫描批次失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (refreshKey === 'scans') load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const openDetail = async (scanNo: string) => {
    setDetailLoading(true);
    setDetail(null);
    try {
      const data = await fetchScan(scanNo);
      setDetail(data);
    } catch (err) {
      message.error((err as Error).message || '加载批次详情失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const doImport = async () => {
    const parsed = safeParse(importJson);
    if (!parsed.ok || !parsed.data) {
      message.error(`JSON 解析失败：${parsed.error}`);
      return;
    }
    setImporting(true);
    try {
      const { evidenceChecksum } = await computeScanChecksum(parsed.data);
      const result = await importScan({ ...parsed.data, evidenceChecksum } as never);
      message.success(`导入成功：${result.scan.scanNo}，生成 ${result.insertedVulns} 条漏洞`);
      setImportOpen(false);
      setImportJson('');
      load();
    } catch (err) {
      message.error((err as Error).message || '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const downloadTemplate = () => {
    const tpl = {
      scanNo: 'SCAN-20261210-0001',
      targetType: 'image',
      targetRef: 'registry.local/app:1.0.0',
      targetDigest: 'sha256:0000...',
      scanner: 'trivy',
      scannerVersion: '0.50.0',
      ruleVersion: '2026.12',
      scanTime: new Date().toISOString(),
      sbom: { components: [{ name: 'libc', version: '2.31' }] },
      licenses: [{ licenseCode: 'MIT' }, { licenseCode: 'Apache-2.0' }],
      cves: [{ cveId: 'CVE-2024-1234', severity: 'high', component: 'openssl', componentVersion: '1.1.1', fixedVersion: '1.1.1w' }],
    };
    const blob = new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'scan-import-template.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <Space style={{ marginBottom: 12 }}>
        <Input.Search
          placeholder="扫描批次 / 目标 / 扫描器"
          allowClear
          style={{ width: 280 }}
          onSearch={(v) => {
            setKeyword(v);
            load();
          }}
        />
        {canWrite && (
          <Button type="primary" onClick={() => setImportOpen(true)}>
            导入扫描批次
          </Button>
        )}
        {canWrite && (
          <Button onClick={downloadTemplate}>下载导入模板</Button>
        )}
        <Button onClick={load}>刷新</Button>
      </Space>

      <Table<TechScanListItem>
        rowKey="scanNo"
        size="small"
        loading={loading}
        dataSource={list}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        onRow={(record) => ({ onClick: () => openDetail(record.scanNo), style: { cursor: 'pointer' } })}
        columns={[
          { title: '批次号', dataIndex: 'scanNo', width: 200 },
          { title: '目标类型', dataIndex: 'targetType', width: 90,
            render: (v) => SCAN_TARGET_TYPES.find((o) => o.value === v)?.label || v },
          { title: '目标', dataIndex: 'targetRef', ellipsis: true },
          { title: '扫描器', dataIndex: 'scanner', width: 100 },
          { title: '扫描时间', dataIndex: 'scanTime', width: 170 },
          { title: '漏洞概览', width: 240,
            render: (_, r) => {
              const s = r.vulnSummary;
              if (!s || s.total === 0) return <Tag>无漏洞</Tag>;
              return (
                <Space size={4}>
                  <Tag color={severityColor('critical')}>严重 {s.critical}</Tag>
                  <Tag color={severityColor('high')}>高 {s.high}</Tag>
                  <Tag color={severityColor('medium')}>中 {s.medium}</Tag>
                  <Tag color={severityColor('low')}>低 {s.low}</Tag>
                </Space>
              );
            } },
          { title: '许可证', dataIndex: 'licenseCount', width: 90, render: (v) => `${v} 项` },
          { title: '导入人', dataIndex: 'importedBy', width: 100 },
        ]}
      />

      <Modal
        title="导入扫描批次"
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        onOk={doImport}
        confirmLoading={importing}
        okText="校验并导入"
        width={720}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="粘贴扫描结果 JSON，提交时平台自动计算证据校验和（sha256）并校验；损坏校验和、超限、未来时间、重复批次将被拒绝。"
        />
        <Upload
          accept=".json"
          showUploadList={false}
          beforeUpload={(file) => {
            const reader = new FileReader();
            reader.onload = () => setImportJson(String(reader.result || ''));
            reader.readAsText(file as unknown as Blob);
            return false;
          }}
        >
          <Button>选择 JSON 文件</Button>
        </Upload>
        <TextArea
          rows={14}
          value={importJson}
          onChange={(e) => setImportJson(e.target.value)}
          placeholder='{ "scanNo": "SCAN-...", "targetType": "image", ... }'
          style={{ marginTop: 12, fontFamily: 'monospace' }}
        />
      </Modal>

      <Drawer
        title={detail ? `批次详情：${detail.scan.scanNo}` : '批次详情'}
        open={!!detail || detailLoading}
        onClose={() => setDetail(null)}
        width={760}
        loading={detailLoading}
      >
        {detail && (
          <>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="批次号">{detail.scan.scanNo}</Descriptions.Item>
              <Descriptions.Item label="扫描器">{detail.scan.scanner} {detail.scan.scannerVersion}</Descriptions.Item>
              <Descriptions.Item label="目标">{detail.scan.targetRef}</Descriptions.Item>
              <Descriptions.Item label="扫描时间">{detail.scan.scanTime}</Descriptions.Item>
              <Descriptions.Item label="证据校验和" span={2}>
                <code style={{ fontSize: 11 }}>{detail.scan.evidenceChecksum}</code>
              </Descriptions.Item>
              <Descriptions.Item label="许可证策略" span={2}>
                <Tag color={licensePolicyColor(detail.license.policy)}>
                  {licensePolicyLabel(detail.license.policy)}
                </Tag>
                {detail.license.denyCodes.length > 0 && (
                  <Tag color="red">deny: {detail.license.denyCodes.join(', ')}</Tag>
                )}
              </Descriptions.Item>
            </Descriptions>

            <div style={{ marginTop: 16 }}>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>CVE 列表（{detail.vulnerabilities.length}）</div>
              <Table<TechVulnerability>
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={detail.vulnerabilities}
                columns={[
                  { title: 'CVE', dataIndex: 'cveId', width: 160 },
                  { title: '级别', dataIndex: 'severity', width: 80,
                    render: (v) => <Tag color={severityColor(v)}>{severityLabel(v)}</Tag> },
                  { title: '组件', dataIndex: 'component' },
                  { title: '版本', dataIndex: 'componentVersion', width: 110 },
                  { title: '状态', dataIndex: 'status', width: 100,
                    render: (v) => <Tag>{vulnStatusLabel(v)}</Tag> },
                ]}
              />
            </div>
          </>
        )}
      </Drawer>
    </>
  );
}

/* ----------------------------- 漏洞处置 ----------------------------- */

function VulnsTab({ canWrite }: { canWrite: boolean }) {
  const [list, setList] = useState<TechVulnerability[]>([]);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<{ severity?: string; status?: string }>({});
  const [handling, setHandling] = useState<TechVulnerability | null>(null);
  const [handleForm] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchVulnerabilities({ ...filters, pageSize: 100 });
      setList(Array.isArray(data?.list) ? data.list : []);
    } catch (err) {
      message.error((err as Error).message || '加载漏洞列表失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  const nextStatuses = (current: string) => {
    const map: Record<string, string[]> = {
      open: ['mitigating', 'accepted', 'closed'],
      mitigating: ['fixed', 'accepted', 'closed'],
      fixed: ['closed'],
      accepted: ['closed'],
      closed: [],
    };
    return map[current] || [];
  };

  const submitHandle = async () => {
    if (!handling) return;
    const values = await handleForm.validateFields();
    setSubmitting(true);
    try {
      const result = await handleVulnerability(handling.id, values);
      message.success(result.note || '处置成功');
      setHandling(null);
      handleForm.resetFields();
      load();
    } catch (err) {
      message.error((err as Error).message || '处置失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Space style={{ marginBottom: 12 }}>
        <Select
          allowClear
          placeholder="严重级别"
          style={{ width: 120 }}
          options={SEVERITY_OPTIONS}
          value={filters.severity}
          onChange={(v) => setFilters({ ...filters, severity: v })}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 120 }}
          options={VULN_STATUS_OPTIONS}
          value={filters.status}
          onChange={(v) => setFilters({ ...filters, status: v })}
        />
        <Button onClick={load}>刷新</Button>
        <TechExportButton type="vulnerabilities" />
      </Space>
      <Table<TechVulnerability>
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={list}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        columns={[
          { title: 'CVE', dataIndex: 'cveId', width: 160 },
          { title: '级别', dataIndex: 'severity', width: 80,
            render: (v) => <Tag color={severityColor(v)}>{severityLabel(v)}</Tag> },
          { title: '组件', dataIndex: 'component', width: 160 },
          { title: '版本', dataIndex: 'componentVersion', width: 110 },
          { title: '修复版本', dataIndex: 'fixedVersion', width: 110 },
          { title: '状态', dataIndex: 'status', width: 100,
            render: (v) => <Tag color={v === 'closed' ? 'green' : 'orange'}>{vulnStatusLabel(v)}</Tag> },
          { title: '工单', dataIndex: 'ticketId', width: 120 },
          { title: '批次', dataIndex: 'scanNo', width: 180 },
          { title: '更新时间', dataIndex: 'updateTime', width: 170 },
          { title: '操作', width: 100, fixed: 'right',
            render: (_, r) => canWrite && nextStatuses(r.status).length > 0 ? (
              <Button size="small" type="link" onClick={() => { setHandling(r); handleForm.setFieldsValue({ status: undefined }); }}>
                处置
              </Button>
            ) : null },
        ]}
      />

      <Drawer
        title={handling ? `处置漏洞：${handling.cveId}` : '处置漏洞'}
        open={!!handling}
        onClose={() => setHandling(null)}
        width={520}
        extra={
          <Button type="primary" loading={submitting} onClick={submitHandle}>
            提交
          </Button>
        }
      >
        {handling && (
          <Form form={handleForm} layout="vertical">
            <Descriptions size="small" column={1} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="当前状态">{vulnStatusLabel(handling.status)}</Descriptions.Item>
              <Descriptions.Item label="组件">{handling.component} {handling.componentVersion}</Descriptions.Item>
            </Descriptions>
            <Form.Item name="status" label="目标状态" rules={[{ required: true, message: '请选择目标状态' }]}>
              <Select
                options={nextStatuses(handling.status).map((s) => ({ value: s, label: vulnStatusLabel(s) }))}
                onChange={(v) => handleForm.setFieldsValue({ status: v })}
              />
            </Form.Item>
            <Form.Item name="ticketId" label="工单号">
              <Input placeholder="如 ITOP-100（关闭/接受必填）" />
            </Form.Item>
            <Form.Item name="evidence" label="处置证据">
              <TextArea rows={4} placeholder="修复说明 / PR 链接 / 截图描述（关闭必填）" />
            </Form.Item>
            <Form.Item name="dueDate" label="到期日期">
              <DatePicker style={{ width: '100%' }} />
            </Form.Item>
            <Alert type="warning" showIcon message="关闭（closed）必须同时提供处置证据与工单号，否则将被拒绝（TECH-4093）。" />
          </Form>
        )}
      </Drawer>
    </>
  );
}

/* ----------------------------- 许可证策略 ----------------------------- */

function LicensesTab({ canWrite }: { canWrite: boolean }) {
  const [list, setList] = useState<TechLicenseRule[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm] = Form.useForm();

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchLicenseRules({ pageSize: 200 });
      setList(Array.isArray(data?.list) ? data.list : []);
    } catch (err) {
      message.error((err as Error).message || '加载许可证策略失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const save = async (code: string, payload: Partial<TechLicenseRule>) => {
    try {
      await updateLicenseRule(code, payload);
      message.success('策略已更新');
      load();
    } catch (err) {
      message.error((err as Error).message || '更新失败');
      load();
    }
  };

  const add = async () => {
    const values = await createForm.validateFields();
    try {
      await createLicenseRule(values);
      message.success('已新增策略');
      setCreating(false);
      createForm.resetFields();
      load();
    } catch (err) {
      message.error((err as Error).message || '新增失败');
    }
  };

  return (
    <>
      <Space style={{ marginBottom: 12 }}>
        {canWrite && <Button type="primary" onClick={() => setCreating(true)}>新增许可证策略</Button>}
        <Button onClick={load}>刷新</Button>
      </Space>
      <Table<TechLicenseRule>
        rowKey="licenseCode"
        size="small"
        loading={loading}
        dataSource={list}
        pagination={{ pageSize: 20, showSizeChanger: true }}
        columns={[
          { title: '许可证代码', dataIndex: 'licenseCode', width: 200 },
          { title: '策略', dataIndex: 'policy', width: 140,
            render: (v, r) => canWrite ? (
              <Select
                size="small"
                style={{ width: 110 }}
                value={v}
                options={LICENSE_POLICY_OPTIONS}
                onChange={(val) => save(r.licenseCode, { policy: val } as never)}
              />
            ) : <Tag color={licensePolicyColor(v)}>{licensePolicyLabel(v)}</Tag> },
          { title: '传播类型', dataIndex: 'transmissionType', width: 140,
            render: (v, r) => canWrite ? (
              <Select
                size="small"
                style={{ width: 110 }}
                value={v}
                options={LICENSE_TRANSMISSION_OPTIONS}
                onChange={(val) => save(r.licenseCode, { transmissionType: val } as never)}
              />
            ) : v },
          { title: '风险等级', dataIndex: 'riskLevel', width: 100,
            render: (v, r) => canWrite ? (
              <Select
                size="small"
                style={{ width: 80 }}
                value={v}
                options={[1, 2, 3].map((n) => ({ value: n, label: `R${n}` }))}
                onChange={(val) => save(r.licenseCode, { riskLevel: val } as never)}
              />
            ) : `R${v}` },
          { title: '备注', dataIndex: 'note' },
          { title: '更新时间', dataIndex: 'updateTime', width: 170 },
        ]}
      />
      <Modal title="新增许可证策略" open={creating} onCancel={() => setCreating(false)} onOk={add} okText="保存">
        <Form form={createForm} layout="vertical">
          <Form.Item name="licenseCode" label="许可证代码（SPDX）" rules={[{ required: true }]}>
            <Input placeholder="如 GPL-3.0-only" />
          </Form.Item>
          <Form.Item name="policy" label="策略" rules={[{ required: true }]} initialValue="review">
            <Select options={LICENSE_POLICY_OPTIONS} />
          </Form.Item>
          <Form.Item name="transmissionType" label="传播类型" initialValue="none">
            <Select options={LICENSE_TRANSMISSION_OPTIONS} />
          </Form.Item>
          <Form.Item name="riskLevel" label="风险等级" initialValue={3}>
            <Select options={[1, 2, 3].map((n) => ({ value: n, label: `R${n}` }))} />
          </Form.Item>
          <Form.Item name="note" label="备注">
            <Input />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

/* ----------------------------- 例外管理 ----------------------------- */

function ExceptionsTab({ canWrite }: { canWrite: boolean }) {
  const [list, setList] = useState<TechException[]>([]);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState<{ scopeType?: string; status?: string }>({});
  const [creating, setCreating] = useState(false);
  const [createForm] = Form.useForm();
  const identity = useGovernanceIdentity();
  const isAdmin = getRoleCode(identity) === 'admin';

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchExceptions({ ...filters, pageSize: 100 });
      setList(Array.isArray(data?.list) ? data.list : []);
    } catch (err) {
      message.error((err as Error).message || '加载例外失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters]);

  const countdown = (expireAt?: string | null) => {
    if (!expireAt) return '-';
    const diff = dayjs(expireAt).diff(dayjs(), 'day');
    if (diff < 0) return '已过期';
    if (diff === 0) return '今天到期';
    return `剩 ${diff} 天`;
  };

  const add = async () => {
    const values = await createForm.validateFields();
    try {
      const result = await createException({
        ...values,
        expireAt: values.expireAt ? dayjs(values.expireAt).format('YYYY-MM-DD HH:mm:ss') : undefined,
      });
      message.success(result.note || '已提交例外申请');
      setCreating(false);
      createForm.resetFields();
      load();
    } catch (err) {
      message.error((err as Error).message || '提交失败');
    }
  };

  return (
    <>
      <Space style={{ marginBottom: 12 }}>
        <Select
          allowClear
          placeholder="范围类型"
          style={{ width: 130 }}
          options={EXCEPTION_SCOPE_OPTIONS}
          value={filters.scopeType}
          onChange={(v) => setFilters({ ...filters, scopeType: v })}
        />
        <Select
          allowClear
          placeholder="状态"
          style={{ width: 120 }}
          options={EXCEPTION_STATUS_OPTIONS}
          value={filters.status}
          onChange={(v) => setFilters({ ...filters, status: v })}
        />
        {canWrite && (
          <Button type="primary" onClick={() => setCreating(true)}>申请例外</Button>
        )}
        <Button onClick={load}>刷新</Button>
      </Space>
      <Table<TechException>
        rowKey="exceptionNo"
        size="small"
        loading={loading}
        dataSource={list}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        columns={[
          { title: '例外号', dataIndex: 'exceptionNo', width: 180 },
          { title: '范围', width: 140,
            render: (_, r) => `${EXCEPTION_SCOPE_OPTIONS.find((o) => o.value === r.scopeType)?.label || r.scopeType}：${r.scopeRef}` },
          { title: '风险', dataIndex: 'riskLevel', width: 70, render: (v) => `R${v}` },
          { title: '到期倒计时', dataIndex: 'expireAt', width: 110,
            render: (v, r) => <Tag color={r.effectiveStatus === 'expired' ? 'default' : 'blue'}>{countdown(v)}</Tag> },
          { title: '实际状态', dataIndex: 'effectiveStatus', width: 100,
            render: (v) => <Tag color={exceptionStatusColor(v)}>{EXCEPTION_STATUS_OPTIONS.find((o) => o.value === v)?.label || v}</Tag> },
          { title: '审批人', dataIndex: 'approver', width: 100 },
          { title: '理由', dataIndex: 'reason', ellipsis: true },
          { title: '操作', width: 160, fixed: 'right',
            render: (_, r) => (
              <Space>
                {isAdmin && r.status === 'active' && !r.approvedAt && canWrite && (
                  <Button size="small" type="link" onClick={async () => {
                    try { const res = await approveException(r.exceptionNo); message.success(res.note); load(); }
                    catch (err) { message.error((err as Error).message); }
                  }}>审批</Button>
                )}
                {canWrite && r.status === 'active' && (
                  <Popconfirm title="确认撤销该例外？撤销后立即失效" onConfirm={async () => {
                    try { const res = await revokeException(r.exceptionNo); message.success(res.note); load(); }
                    catch (err) { message.error((err as Error).message); }
                  }}>
                    <Button size="small" type="link" danger>撤销</Button>
                  </Popconfirm>
                )}
              </Space>
            ) },
        ]}
      />
      <Modal title="申请例外" open={creating} onCancel={() => setCreating(false)} onOk={add} okText="提交">
        <Form form={createForm} layout="vertical">
          <Form.Item name="scopeType" label="范围类型" rules={[{ required: true }]} initialValue="asset">
            <Select options={EXCEPTION_SCOPE_OPTIONS} />
          </Form.Item>
          <Form.Item name="scopeRef" label="范围引用（资产ID/版本/CVE/许可证代码）" rules={[{ required: true }]}>
            <Input placeholder="如 1 或 CVE-2024-1234" />
          </Form.Item>
          <Form.Item name="reason" label="例外理由" rules={[{ required: true }]}>
            <TextArea rows={3} />
          </Form.Item>
          <Form.Item name="riskLevel" label="风险等级" initialValue={3}>
            <Select options={[1, 2, 3].map((n) => ({ value: n, label: `R${n}` }))} />
          </Form.Item>
          <Form.Item name="approver" label="指定审批人">
            <Input placeholder="admin" />
          </Form.Item>
          <Form.Item name="expireAt" label="到期时间（必填）" rules={[{ required: true, message: '例外必须设置到期时间' }]}>
            <DatePicker showTime style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
