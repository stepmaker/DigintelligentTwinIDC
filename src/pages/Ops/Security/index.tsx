import { PageContainer } from '@ant-design/pro-components';
import { useAccess } from '@umijs/max';
import {
  Button,
  Card,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  message,
} from 'antd';
import { ClipboardList, RefreshCw, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  applySecurityBaselineDef,
  checkSecurityBaseline,
  createBaselineWorkorder,
  createSecurityBaselineDef,
  deleteSecurityBaselineDef,
  getSecurityBaselineDefs,
  getSecurityBaselines,
  getSecurityEvents,
  getSecurityWorkorders,
  updateSecurityBaselineDef,
  updateSecurityWorkorder,
  type SecurityBaseline,
  type SecurityBaselineDef,
  type SecurityEvent,
  type SecurityWorkorder,
} from '@/services/ops/security';
import {
  OPS_LEVEL_LABELS,
  OPS_RESULT_LABELS,
  OPS_TYPE_LABELS,
  opsLabel,
} from '../labels';

const levelColor: Record<string, string> = {
  critical: 'red',
  major: 'volcano',
  warning: 'orange',
  info: 'blue',
};

const resultColor: Record<string, string> = {
  pass: 'green',
  fail: 'red',
  unknown: 'default',
};

const formatTime = (time: string | null) =>
  time ? new Date(time).toLocaleString('zh-CN') : '-';

const SecurityPage: React.FC = () => {
  const access = useAccess();
  const [activeTab, setActiveTab] = useState('events');
  const [keyword, setKeyword] = useState('');

  const [eventLoading, setEventLoading] = useState(true);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [eventTotal, setEventTotal] = useState(0);
  const [eventPage, setEventPage] = useState(1);
  const [eventLevel, setEventLevel] = useState('');
  const [sourceType, setSourceType] = useState('');
  const [criticalCount, setCriticalCount] = useState(0);
  const [openCount, setOpenCount] = useState(0);

  const [baselineLoading, setBaselineLoading] = useState(true);
  const [baselines, setBaselines] = useState<SecurityBaseline[]>([]);
  const [baselineTotal, setBaselineTotal] = useState(0);
  const [baselinePage, setBaselinePage] = useState(1);
  const [checkResult, setCheckResult] = useState('');
  const [failCount, setFailCount] = useState(0);
  const [checkModalOpen, setCheckModalOpen] = useState(false);
  const [checkSubmitting, setCheckSubmitting] = useState(false);
  const [checkTarget, setCheckTarget] = useState<SecurityBaseline | null>(null);
  const [checkForm] = Form.useForm();

  const [woLoading, setWoLoading] = useState(true);
  const [workorders, setWorkorders] = useState<SecurityWorkorder[]>([]);
  const [woTotal, setWoTotal] = useState(0);
  const [woPage, setWoPage] = useState(1);
  const [woStatus, setWoStatus] = useState('');
  const [woSummary, setWoSummary] = useState({ openCount: 0, overdueCount: 0 });

  const [defLoading, setDefLoading] = useState(true);
  const [defs, setDefs] = useState<SecurityBaselineDef[]>([]);
  const [defTotal, setDefTotal] = useState(0);
  const [defPage, setDefPage] = useState(1);
  const [defRisk, setDefRisk] = useState('');
  const [defEnabledCount, setDefEnabledCount] = useState(0);
  const [defModalOpen, setDefModalOpen] = useState(false);
  const [defSubmitting, setDefSubmitting] = useState(false);
  const [editingDef, setEditingDef] = useState<SecurityBaselineDef | null>(null);
  const [defForm] = Form.useForm();
  const [applyTarget, setApplyTarget] = useState<SecurityBaselineDef | null>(null);
  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [applySubmitting, setApplySubmitting] = useState(false);
  const [applyForm] = Form.useForm();

  const pageSize = 10;

  const fetchEvents = useCallback(async () => {
    setEventLoading(true);
    try {
      const res = await getSecurityEvents({
        page: eventPage,
        pageSize,
        level: eventLevel || undefined,
        sourceType: sourceType || undefined,
        keyword: keyword || undefined,
      });
      setEvents(res.list);
      setEventTotal(res.total);
      setCriticalCount(res.criticalCount);
      setOpenCount(res.openCount);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setEventLoading(false);
    }
  }, [eventPage, eventLevel, sourceType, keyword]);

  const fetchBaselines = useCallback(async () => {
    setBaselineLoading(true);
    try {
      const res = await getSecurityBaselines({
        page: baselinePage,
        pageSize,
        checkResult: checkResult || undefined,
        keyword: keyword || undefined,
      });
      setBaselines(res.list);
      setBaselineTotal(res.total);
      setFailCount(res.failCount);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setBaselineLoading(false);
    }
  }, [baselinePage, checkResult, keyword]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  useEffect(() => {
    fetchBaselines();
  }, [fetchBaselines]);

  const fetchWorkorders = useCallback(async () => {
    setWoLoading(true);
    try {
      const res = await getSecurityWorkorders({
        page: woPage,
        pageSize,
        status: woStatus || undefined,
        keyword: keyword || undefined,
      });
      setWorkorders(res.list);
      setWoTotal(res.total);
      setWoSummary(res.summary);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setWoLoading(false);
    }
  }, [woPage, woStatus, keyword]);

  useEffect(() => {
    fetchWorkorders();
  }, [fetchWorkorders]);

  const fetchDefs = useCallback(async () => {
    setDefLoading(true);
    try {
      const res = await getSecurityBaselineDefs({
        page: defPage,
        pageSize,
        riskLevel: defRisk || undefined,
        keyword: keyword || undefined,
      });
      setDefs(res.list);
      setDefTotal(res.total);
      setDefEnabledCount(res.enabledCount);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setDefLoading(false);
    }
  }, [defPage, defRisk, keyword]);

  useEffect(() => {
    fetchDefs();
  }, [fetchDefs]);

  const openDefModal = (record?: SecurityBaselineDef) => {
    setEditingDef(record || null);
    defForm.setFieldsValue(
      record
        ? {
            defCode: record.defCode,
            defName: record.defName,
            category: record.category,
            riskLevel: record.riskLevel,
            checkMethod: record.checkMethod,
            standard: record.standard,
            description: record.description,
            status: record.status,
          }
        : { riskLevel: 'warning', checkMethod: 'manual', status: 1 },
    );
    setDefModalOpen(true);
  };

  const submitDef = async () => {
    const values = await defForm.validateFields();
    setDefSubmitting(true);
    try {
      if (editingDef) {
        await updateSecurityBaselineDef(editingDef.id, {
          defName: values.defName,
          category: values.category,
          riskLevel: values.riskLevel,
          checkMethod: values.checkMethod,
          standard: values.standard,
          description: values.description,
          status: values.status,
        });
      } else {
        await createSecurityBaselineDef(values);
      }
      message.success(editingDef ? '基线定义已更新' : '基线定义已创建');
      setDefModalOpen(false);
      defForm.resetFields();
      fetchDefs();
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setDefSubmitting(false);
    }
  };

  const removeDef = async (record: SecurityBaselineDef) => {
    await deleteSecurityBaselineDef(record.id);
    message.success(`基线定义 ${record.defCode} 已删除`);
    fetchDefs();
  };

  const openApplyModal = (record: SecurityBaselineDef) => {
    setApplyTarget(record);
    applyForm.resetFields();
    setApplyModalOpen(true);
  };

  const submitApply = async () => {
    if (!applyTarget) return;
    const values = await applyForm.validateFields();
    const assetIds = String(values.assetIds || '')
      .split(/[\n,，;；\s]+/)
      .map((item: string) => item.trim())
      .filter((item: string) => item.length > 0);
    if (assetIds.length === 0) {
      message.warning('请填写至少一个资产 ID');
      return;
    }
    setApplySubmitting(true);
    try {
      const res = await applySecurityBaselineDef(applyTarget.id, assetIds);
      message.success(`已下发至 ${res.applied} 个资产`);
      setApplyModalOpen(false);
      applyForm.resetFields();
      fetchBaselines();
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setApplySubmitting(false);
    }
  };

  const submitCheck = async () => {
    if (!checkTarget) return;
    const values = await checkForm.validateFields();
    setCheckSubmitting(true);
    try {
      await checkSecurityBaseline(checkTarget.id, values);
      message.success('基线检查结果已登记');
      setCheckModalOpen(false);
      checkForm.resetFields();
      fetchBaselines();
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setCheckSubmitting(false);
    }
  };

  const createWorkorder = async (record: SecurityBaseline) => {
    if (record.checkResult !== 'fail') {
      message.warning('仅未通过的基线可生成整改工单');
      return;
    }
    await createBaselineWorkorder(record.id, {});
    message.success('安全工单已创建');
    fetchWorkorders();
  };

  const updateWorkorderStatus = async (
    record: SecurityWorkorder,
    status: 'processing' | 'done',
  ) => {
    await updateSecurityWorkorder(record.id, { status });
    message.success(`工单 ${record.workorderNo} 已更新为 ${status === 'done' ? '完成' : '处理中'}`);
    fetchWorkorders();
  };

  const eventColumns = [
    {
      title: '安全事件',
      key: 'event',
      render: (_: unknown, record: SecurityEvent) => (
        <div>
          <div style={{ fontWeight: 500 }}>
            {opsLabel(record.eventType, OPS_TYPE_LABELS, '事件')}
          </div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.externalId || '-'}
          </div>
        </div>
      ),
    },
    {
      title: '来源',
      dataIndex: 'sourceType',
      key: 'sourceType',
      width: 100,
      render: (value: string | null) => (
        <Tag>{opsLabel(value, OPS_TYPE_LABELS)}</Tag>
      ),
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 90,
      render: (value: string | null) => (
        <Tag color={levelColor[value || ''] || 'default'}>
          {opsLabel(value, OPS_LEVEL_LABELS)}
        </Tag>
      ),
    },
    {
      title: '源 / 目的 IP',
      key: 'ips',
      width: 200,
      render: (_: unknown, record: SecurityEvent) => (
        <span>
          {record.srcIp || '-'} → {record.dstIp || '-'}
        </span>
      ),
    },
    {
      title: '描述',
      dataIndex: 'description',
      key: 'description',
      ellipsis: true,
    },
    {
      title: '发生时间',
      dataIndex: 'eventTime',
      key: 'eventTime',
      width: 180,
      render: formatTime,
    },
  ];

  const baselineColumns = [
    {
      title: '基线',
      key: 'baseline',
      render: (_: unknown, record: SecurityBaseline) => (
        <div>
          <div style={{ fontWeight: 500 }}>
            {record.baselineName || record.baselineCode}
          </div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.assetName || record.assetId}
          </div>
        </div>
      ),
    },
    {
      title: '检查结果',
      dataIndex: 'checkResult',
      key: 'checkResult',
      width: 110,
      render: (value: string) => (
        <Tag color={resultColor[value] || 'default'}>
          {opsLabel(value, OPS_RESULT_LABELS)}
        </Tag>
      ),
    },
    {
      title: '风险级别',
      dataIndex: 'riskLevel',
      key: 'riskLevel',
      width: 110,
      render: (value: string | null) => (
        <Tag color={levelColor[value || ''] || 'default'}>
          {opsLabel(value, OPS_LEVEL_LABELS)}
        </Tag>
      ),
    },
    {
      title: '详情',
      dataIndex: 'detail',
      key: 'detail',
      ellipsis: true,
    },
    {
      title: '检查时间',
      dataIndex: 'checkTime',
      key: 'checkTime',
      width: 180,
      render: formatTime,
    },
    {
      title: '操作',
      key: 'action',
      width: 180,
      render: (_: unknown, record: SecurityBaseline) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            disabled={!access.canOpsWrite}
            onClick={() => {
              setCheckTarget(record);
              checkForm.setFieldsValue({
                checkResult: record.checkResult || 'fail',
                detail: record.detail || '',
              });
              setCheckModalOpen(true);
            }}
          >
            登记结果
          </Button>
          <Button
            type="link"
            size="small"
            disabled={!access.canOpsWrite || record.checkResult !== 'fail'}
            onClick={() => createWorkorder(record)}
          >
            生成工单
          </Button>
        </Space>
      ),
    },
  ];

  const woColumns = [
    {
      title: '工单',
      key: 'workorder',
      render: (_: unknown, record: SecurityWorkorder) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.title}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.workorderNo} / {record.assetName || record.assetId || '-'}
          </div>
        </div>
      ),
    },
    {
      title: '风险级别',
      dataIndex: 'riskLevel',
      key: 'riskLevel',
      width: 100,
      render: (value: string) => (
        <Tag color={levelColor[value] || 'default'}>
          {opsLabel(value, OPS_LEVEL_LABELS)}
        </Tag>
      ),
    },
    {
      title: '负责人',
      dataIndex: 'assignee',
      key: 'assignee',
      width: 110,
      render: (value: string | null) => value || '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (value: string) => (
        <Tag
          color={
            value === 'open' ? 'orange' : value === 'processing' ? 'blue' : 'green'
          }
        >
          {value}
        </Tag>
      ),
    },
    {
      title: '截止时间',
      dataIndex: 'dueTime',
      key: 'dueTime',
      width: 170,
      render: formatTime,
    },
    {
      title: '操作',
      key: 'action',
      width: 150,
      render: (_: unknown, record: SecurityWorkorder) =>
        record.status === 'done' || record.status === 'closed' ? (
          '-'
        ) : (
          <Space size={4}>
            {record.status === 'open' && (
              <Button
                type="link"
                size="small"
                disabled={!access.canOpsWrite}
                onClick={() => updateWorkorderStatus(record, 'processing')}
              >
                开始处理
              </Button>
            )}
            <Button
              type="link"
              size="small"
              disabled={!access.canOpsWrite}
              onClick={() => updateWorkorderStatus(record, 'done')}
            >
              完成
            </Button>
          </Space>
        ),
    },
  ];

  const defColumns = [
    {
      title: '基线定义',
      key: 'def',
      render: (_: unknown, record: SecurityBaselineDef) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.defName}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.defCode}
          </div>
        </div>
      ),
    },
    {
      title: '分类',
      dataIndex: 'category',
      key: 'category',
      width: 110,
      render: (value: string | null) => (
        <Tag>{opsLabel(value, OPS_TYPE_LABELS)}</Tag>
      ),
    },
    {
      title: '风险级别',
      dataIndex: 'riskLevel',
      key: 'riskLevel',
      width: 100,
      render: (value: string) => (
        <Tag color={levelColor[value] || 'default'}>
          {opsLabel(value, OPS_LEVEL_LABELS)}
        </Tag>
      ),
    },
    {
      title: '检查方式',
      dataIndex: 'checkMethod',
      key: 'checkMethod',
      width: 100,
      render: (value: string) => (
        <Tag>{opsLabel(value, OPS_TYPE_LABELS)}</Tag>
      ),
    },
    {
      title: '标准 / 说明',
      key: 'standard',
      ellipsis: true,
      render: (_: unknown, record: SecurityBaselineDef) =>
        record.standard || record.description || '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: number) => (
        <Tag color={value === 1 ? 'green' : 'default'}>
          {value === 1 ? '启用' : '停用'}
        </Tag>
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 180,
      render: (_: unknown, record: SecurityBaselineDef) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            disabled={!access.canOpsWrite}
            onClick={() => openDefModal(record)}
          >
            编辑
          </Button>
          <Button
            type="link"
            size="small"
            disabled={!access.canOpsWrite || record.status !== 1}
            onClick={() => openApplyModal(record)}
          >
            下发
          </Button>
          <Button
            type="link"
            size="small"
            danger
            disabled={!access.canOpsWrite}
            onClick={() => removeDef(record)}
          >
            删除
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <PageContainer
      header={{
        title: '安全运维',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">安全事件</Tag>
            <Tag color="blue">安全基线</Tag>
            <Tag color="blue">基线定义</Tag>
          </Space>
        ),
      }}
      extra={[
        <Button
          key="refresh"
          icon={<RefreshCw size={14} />}
          onClick={() => {
            if (activeTab === 'events') fetchEvents();
            else if (activeTab === 'workorders') fetchWorkorders();
            else if (activeTab === 'defs') fetchDefs();
            else fetchBaselines();
          }}
        >
          刷新
        </Button>,
      ]}
    >
      <Card>
        <Input.Search
          allowClear
          placeholder="事件描述 / IP / 基线编码"
          style={{ width: 300, marginBottom: 16 }}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          onSearch={() => {
            setEventPage(1);
            setBaselinePage(1);
          }}
        />
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'events',
              label: (
                <span>
                  <ShieldAlert size={14} /> 安全事件
                  {criticalCount > 0 ? `（${criticalCount} 严重）` : ''}
                </span>
              ),
              children: (
                <>
                  <Space style={{ marginBottom: 16 }} wrap>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="级别"
                      value={eventLevel || undefined}
                      onChange={(value) => {
                        setEventPage(1);
                        setEventLevel(value || '');
                      }}
                    >
                      <Select.Option value="critical">critical</Select.Option>
                      <Select.Option value="major">major</Select.Option>
                      <Select.Option value="warning">warning</Select.Option>
                      <Select.Option value="info">info</Select.Option>
                    </Select>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="来源类型"
                      value={sourceType || undefined}
                      onChange={(value) => {
                        setEventPage(1);
                        setSourceType(value || '');
                      }}
                    >
                      <Select.Option value="waf">WAF</Select.Option>
                      <Select.Option value="ids">IDS</Select.Option>
                      <Select.Option value="ips">IPS</Select.Option>
                      <Select.Option value="bastion">堡垒机</Select.Option>
                      <Select.Option value="firewall">防火墙</Select.Option>
                    </Select>
                    <Tag color="orange">未处置 {openCount}</Tag>
                  </Space>
                  <Table
                    loading={eventLoading}
                    columns={eventColumns}
                    dataSource={events}
                    rowKey="id"
                    pagination={{
                      current: eventPage,
                      pageSize,
                      total: eventTotal,
                      showTotal: (count) => `共 ${count} 条事件`,
                      onChange: setEventPage,
                    }}
                  />
                </>
              ),
            },
            {
              key: 'baselines',
              label: `基线检查${failCount > 0 ? `（${failCount} 未通过）` : ''}`,
              children: (
                <>
                  <Space style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="检查结果"
                      value={checkResult || undefined}
                      onChange={(value) => {
                        setBaselinePage(1);
                        setCheckResult(value || '');
                      }}
                    >
                      <Select.Option value="pass">通过</Select.Option>
                      <Select.Option value="fail">未通过</Select.Option>
                      <Select.Option value="unknown">未知</Select.Option>
                    </Select>
                  </Space>
                  <Table
                    loading={baselineLoading}
                    columns={baselineColumns}
                    dataSource={baselines}
                    rowKey="id"
                    pagination={{
                      current: baselinePage,
                      pageSize,
                      total: baselineTotal,
                      showTotal: (count) => `共 ${count} 项`,
                      onChange: setBaselinePage,
                    }}
                  />
                </>
              ),
            },
            {
              key: 'workorders',
              label: `安全工单${woSummary.openCount > 0 ? `（${woSummary.openCount}）` : ''}`,
              children: (
                <>
                  <Space style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="工单状态"
                      value={woStatus || undefined}
                      onChange={(value) => {
                        setWoPage(1);
                        setWoStatus(value || '');
                      }}
                    >
                      <Select.Option value="open">待处理</Select.Option>
                      <Select.Option value="processing">处理中</Select.Option>
                      <Select.Option value="done">已完成</Select.Option>
                      <Select.Option value="closed">已关闭</Select.Option>
                    </Select>
                    <Tag color="orange">待处理 {woSummary.openCount}</Tag>
                    <Tag color="red">逾期 {woSummary.overdueCount}</Tag>
                  </Space>
                  <Table
                    loading={woLoading}
                    columns={woColumns}
                    dataSource={workorders}
                    rowKey="id"
                    pagination={{
                      current: woPage,
                      pageSize,
                      total: woTotal,
                      showTotal: (count) => `共 ${count} 个工单`,
                      onChange: setWoPage,
                    }}
                  />
                </>
              ),
            },
            {
              key: 'defs',
              label: (
                <span>
                  <ClipboardList size={14} /> 基线定义
                  {defEnabledCount > 0 ? `（${defEnabledCount} 启用）` : ''}
                </span>
              ),
              children: (
                <>
                  <Space wrap style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="风险级别"
                      value={defRisk || undefined}
                      onChange={(value) => {
                        setDefPage(1);
                        setDefRisk(value || '');
                      }}
                    >
                      <Select.Option value="critical">critical</Select.Option>
                      <Select.Option value="major">major</Select.Option>
                      <Select.Option value="warning">warning</Select.Option>
                      <Select.Option value="info">info</Select.Option>
                    </Select>
                    <Button
                      type="primary"
                      disabled={!access.canOpsWrite}
                      onClick={() => openDefModal()}
                    >
                      新增定义
                    </Button>
                  </Space>
                  <Table
                    loading={defLoading}
                    columns={defColumns}
                    dataSource={defs}
                    rowKey="id"
                    pagination={{
                      current: defPage,
                      pageSize,
                      total: defTotal,
                      showTotal: (count) => `共 ${count} 条定义`,
                      onChange: setDefPage,
                    }}
                  />
                </>
              ),
            },
          ]}
        />
        <Modal
          title={editingDef ? `编辑基线定义：${editingDef.defCode}` : '新增基线定义'}
          open={defModalOpen}
          confirmLoading={defSubmitting}
          onOk={submitDef}
          onCancel={() => setDefModalOpen(false)}
          destroyOnClose
        >
          <Form form={defForm} layout="vertical">
            <Form.Item
              name="defCode"
              label="定义编码"
              rules={[{ required: true, message: '请输入定义编码' }]}
            >
              <Input disabled={!!editingDef} placeholder="如 OS-SSH-PWD-01" />
            </Form.Item>
            <Form.Item
              name="defName"
              label="定义名称"
              rules={[{ required: true, message: '请输入定义名称' }]}
            >
              <Input placeholder="如 禁止 SSH 密码登录" />
            </Form.Item>
            <Form.Item name="category" label="分类">
              <Select allowClear placeholder="选填">
                <Select.Option value="os">操作系统</Select.Option>
                <Select.Option value="db">数据库</Select.Option>
                <Select.Option value="network">网络设备</Select.Option>
                <Select.Option value="middleware">中间件</Select.Option>
                <Select.Option value="account">账号口令</Select.Option>
              </Select>
            </Form.Item>
            <Form.Item name="riskLevel" label="风险级别">
              <Select>
                <Select.Option value="critical">critical</Select.Option>
                <Select.Option value="major">major</Select.Option>
                <Select.Option value="warning">warning</Select.Option>
                <Select.Option value="info">info</Select.Option>
              </Select>
            </Form.Item>
            <Form.Item name="checkMethod" label="检查方式">
              <Select>
                <Select.Option value="manual">人工</Select.Option>
                <Select.Option value="script">脚本</Select.Option>
                <Select.Option value="agent">Agent</Select.Option>
              </Select>
            </Form.Item>
            <Form.Item name="standard" label="合规依据">
              <Input.TextArea rows={2} placeholder="如 等保 2.0 身份鉴别条款" />
            </Form.Item>
            <Form.Item name="description" label="检查说明">
              <Input.TextArea rows={2} placeholder="检查方法与整改建议" />
            </Form.Item>
            <Form.Item name="status" label="状态">
              <Select>
                <Select.Option value={1}>启用</Select.Option>
                <Select.Option value={0}>停用</Select.Option>
              </Select>
            </Form.Item>
          </Form>
        </Modal>
        <Modal
          title={`下发基线定义：${applyTarget?.defName || applyTarget?.defCode || ''}`}
          open={applyModalOpen}
          confirmLoading={applySubmitting}
          onOk={submitApply}
          onCancel={() => setApplyModalOpen(false)}
          destroyOnClose
        >
          <Form form={applyForm} layout="vertical">
            <Form.Item
              name="assetIds"
              label="资产 ID"
              rules={[{ required: true, message: '请输入资产 ID' }]}
              extra="支持换行、逗号或空格分隔，单次最多 200 个"
            >
              <Input.TextArea rows={5} placeholder={'如：\nSRV-APP-01\nSRV-APP-02'} />
            </Form.Item>
          </Form>
        </Modal>
        <Modal
          title={`登记基线检查结果：${checkTarget?.baselineName || checkTarget?.baselineCode || ''}`}
          open={checkModalOpen}
          confirmLoading={checkSubmitting}
          onOk={submitCheck}
          onCancel={() => setCheckModalOpen(false)}
          destroyOnClose
        >
          <Form form={checkForm} layout="vertical">
            <Form.Item name="checkResult" label="检查结果" rules={[{ required: true }]}>
              <Select>
                <Select.Option value="pass">通过</Select.Option>
                <Select.Option value="fail">未通过</Select.Option>
                <Select.Option value="unknown">未知</Select.Option>
              </Select>
            </Form.Item>
            <Form.Item name="detail" label="检查详情">
              <Input.TextArea rows={3} placeholder="例如：允许 SSH 密码登录" />
            </Form.Item>
          </Form>
        </Modal>
      </Card>
    </PageContainer>
  );
};

export default SecurityPage;
