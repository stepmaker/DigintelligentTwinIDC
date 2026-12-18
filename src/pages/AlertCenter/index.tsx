import { PageContainer } from '@ant-design/pro-components';
import { history, useAccess, useModel, useSearchParams } from '@umijs/max';
import {
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Input,
  message,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  Box,
  CheckCheck,
  Clock,
  Info,
  Server,
  Settings,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ackOpsAlert,
  clearOpsAlert,
  closeOpsAlert,
  getOpsAlertDetail,
  getOpsAlerts,
  type OpsAlert,
  type OpsAlertDetail,
} from '@/services/ops/alert';
import { triggerAgentEvent } from '@/services/agent';
import { getOverviewSummary } from '@/services/ops/overview';
import { getAlertEvidence, type AlertEvidence } from '@/services/ops/perception';
import {
  computePriority,
  createTicket,
  toTicketPathKey,
} from '@/services/workorder';
import type { CIBinding } from '@/services/workorder';
import styles from './index.less';

const { TextArea } = Input;

const levelIcons: Record<string, React.ReactNode> = {
  critical: <XCircle size={18} className={styles.levelCritical} />,
  major: <AlertCircle size={18} className={styles.levelError} />,
  warning: <AlertTriangle size={18} className={styles.levelWarning} />,
  info: <Info size={18} className={styles.levelInfo} />,
};

const levelConfig: Record<string, { color: string; text: string }> = {
  critical: { color: 'error', text: '紧急' },
  major: { color: 'volcano', text: '重大' },
  warning: { color: 'warning', text: '警告' },
  info: { color: 'processing', text: '提示' },
};

const statusConfig: Record<number, { color: string; text: string }> = {
  0: { color: 'error', text: '未确认' },
  1: { color: 'processing', text: '已确认' },
  2: { color: 'default', text: '已清除' },
  3: { color: 'success', text: '已关闭' },
};

const domainLabels: Record<string, string> = {
  device: '设备',
  donghuan: '动环',
  storage: '存储',
  network: '网络',
  security: '安全',
  compute: '算力',
};

/** 告警级别 → 工单紧急度（1 最紧急） */
const mapAlertLevelToUrgency = (level: string): 1 | 2 | 3 | 4 => {
  if (level === 'critical' || level === 'major') return 1;
  if (level === 'warning') return 2;
  return 3;
};

const formatTime = (time?: string | null) => {
  if (!time) return '-';
  const date = new Date(time);
  const diff = Date.now() - date.getTime();
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  return date.toLocaleString('zh-CN');
};

const AlertCenter: React.FC = () => {
  const access = useAccess();
  const { initialState } = useModel('@@initialState');
  const currentUser = initialState?.currentUser;
  const [searchParams] = useSearchParams();
  const [assetFilter, setAssetFilter] = useState(searchParams.get('assetId') || '');

  const [convertingId, setConvertingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [alerts, setAlerts] = useState<OpsAlert[]>([]);
  const [stats, setStats] = useState<{
    critical: number;
    major: number;
    warning: number;
    pending: number;
  } | null>(null);
  const [total, setTotal] = useState(0);
  const [current, setCurrent] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selectedLevel, setSelectedLevel] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');
  const [keyword, setKeyword] = useState('');
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  const [ackModalVisible, setAckModalVisible] = useState(false);
  const [currentAlert, setCurrentAlert] = useState<OpsAlert | null>(null);
  const [ackNotes, setAckNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<OpsAlertDetail | null>(null);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [evidence, setEvidence] = useState<AlertEvidence | null>(null);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiDegraded, setAiDegraded] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [lastRefreshTime, setLastRefreshTime] = useState<Date>(new Date());
  const refreshTimerRef = useRef<NodeJS.Timeout | null>(null);

  const fetchData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [alertRes, summary] = await Promise.all([
          getOpsAlerts({
            page: current,
            pageSize,
            level: selectedLevel || undefined,
            status: selectedStatus || undefined,
            assetId: assetFilter || undefined,
            keyword: keyword || undefined,
          }),
          getOverviewSummary(),
        ]);
        setAlerts(alertRes.list);
        setTotal(alertRes.total);
        setStats({
          critical: summary.alerts.byLevel.critical,
          major: summary.alerts.byLevel.major,
          warning: summary.alerts.byLevel.warning,
          pending: summary.alerts.pending,
        });
        setLastRefreshTime(new Date());
      } catch (error) {
        if (!silent) {
          message.error((error as Error).message || '获取告警数据失败');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [current, pageSize, selectedLevel, selectedStatus, assetFilter, keyword],
  );

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    refreshTimerRef.current = setInterval(() => {
      fetchData(true);
    }, 30000);
    return () => {
      if (refreshTimerRef.current) clearInterval(refreshTimerRef.current);
    };
  }, [fetchData]);

  const handleAcknowledge = (alert: OpsAlert) => {
    setCurrentAlert(alert);
    setAckNotes('');
    setAckModalVisible(true);
  };

  const handleAckSubmit = async () => {
    if (!currentAlert) return;
    setSubmitting(true);
    try {
      await ackOpsAlert(currentAlert.id);
      message.success('告警已确认');
      setAckModalVisible(false);
      fetchData();
    } catch (error) {
      message.error((error as Error).message || '确认失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClear = async (alert: OpsAlert) => {
    try {
      await clearOpsAlert(alert.id);
      message.success('告警已清除');
      fetchData();
    } catch (error) {
      message.error((error as Error).message || '清除失败');
    }
  };

  const handleClose = async (alert: OpsAlert) => {
    try {
      await closeOpsAlert(alert.id);
      message.success('告警已关闭');
      fetchData();
    } catch (error) {
      message.error((error as Error).message || '关闭失败');
    }
  };

  const openDetail = async (alert: OpsAlert) => {
    setDetailOpen(true);
    setDetail(null);
    setAiSummary(null);
    setAiDegraded(false);
    setAiError(null);
    try {
      setDetail(await getOpsAlertDetail(alert.id));
    } catch (error) {
      message.error((error as Error).message || '获取详情失败');
    }
  };

  /** 触发 AI 智能摘要（P1 核心 UI 落点） */
  const handleTriggerAISummary = async (alert: OpsAlert) => {
    setAiLoading(true);
    setAiError(null);
    setAiSummary(null);
    setAiDegraded(false);
    try {
      const resp = await triggerAgentEvent({
        eventNo: alert.alertNo,
        stage: 'detect',
        alertLevel: alert.level,
        symptom: alert.ruleName || alert.metricCode,
        assetName: alert.assetName || alert.assetId,
        assetId: alert.assetId,
        context: {
          alertNo: alert.alertNo,
          assetId: alert.assetId,
          assetName: alert.assetName,
          level: alert.level,
          metricCode: alert.metricCode,
          alertValue: alert.alertValue,
          threshold: alert.threshold,
          ruleName: alert.ruleName,
        },
      });
      if (resp.summary?.summary) {
        setAiSummary(resp.summary.summary);
        setAiDegraded(Boolean(resp.summary.degraded));
      } else {
        setAiError('AI 摘要未返回内容');
      }
    } catch (error) {
      const msg = (error as Error).message || 'AI 摘要触发失败';
      setAiError(msg);
      message.error(msg);
    } finally {
      setAiLoading(false);
    }
  };

  const openEvidence = async (alert: OpsAlert) => {
    setEvidenceOpen(true);
    setEvidence(null);
    try {
      setEvidence(await getAlertEvidence(alert.id));
    } catch (error) {
      message.error((error as Error).message || '获取证据失败');
      setEvidenceOpen(false);
    }
  };

  /** 一键转工单 */
  const handleConvertToTicket = async (alert: OpsAlert) => {
    const urgency = mapAlertLevelToUrgency(alert.level);
    const ciBindings: CIBinding[] = alert.assetId
      ? [{ type: 'device', id: alert.assetId, name: alert.assetName ?? alert.assetId }]
      : [];

    setConvertingId(alert.id);
    try {
      const workOrder = await createTicket({
        type: 'incident',
        title: `【告警】${alert.metricCode || '未知指标'} - ${alert.assetName || alert.assetId}`,
        description: `${alert.alertNo} ${alert.ruleName || ''} 当前值 ${alert.alertValue ?? '-'} 阈值 ${alert.threshold ?? '-'}`,
        ciBindings,
        priority: {
          impact: 3,
          urgency,
          priority: computePriority(3, urgency),
        },
        requester: currentUser?.name ?? 'admin',
        relatedAlarmId: String(alert.id),
      });

      if (workOrder) {
        message.success(`已创建工单 ${workOrder.ref || workOrder.itopKey}`);
        history.push(`/workorder/detail/${toTicketPathKey(workOrder.itopKey)}`);
      } else {
        message.error('创建工单失败，请检查 iTop 服务');
      }
    } catch (error) {
      console.error('[AlertCenter] convert to ticket failed:', error);
      message.error('创建工单异常');
    } finally {
      setConvertingId(null);
    }
  };

  const batchHandle = async (action: 'ack' | 'clear') => {
    const targets = alerts.filter((item) =>
      action === 'ack' ? item.status === 0 : item.status === 0 || item.status === 1,
    );
    const ids = targets.filter((item) => selectedRows.includes(item.id));
    if (ids.length === 0) {
      message.warning(
        action === 'ack' ? '请选择未确认的告警' : '请选择未清除的告警',
      );
      return;
    }
    const results = await Promise.allSettled(
      ids.map((item) => (action === 'ack' ? ackOpsAlert(item.id) : clearOpsAlert(item.id))),
    );
    const failed = results.filter((item) => item.status === 'rejected').length;
    if (failed === 0) {
      message.success(
        `${action === 'ack' ? '批量确认' : '批量清除'} ${ids.length} 条告警成功`,
      );
    } else {
      message.warning(`成功 ${ids.length - failed} 条，失败 ${failed} 条`);
    }
    setSelectedRows([]);
    fetchData();
  };

  const formatLastRefresh = () => {
    const diff = Math.floor((Date.now() - lastRefreshTime.getTime()) / 1000);
    if (diff < 5) return '刚刚更新';
    if (diff < 60) return `${diff}秒前更新`;
    return `${Math.floor(diff / 60)}分钟前更新`;
  };

  const columns = [
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 80,
      render: (level: string) => (
        <Tooltip title={levelConfig[level]?.text || level}>
          {levelIcons[level] || <Info size={18} />}
        </Tooltip>
      ),
    },
    {
      title: '告警内容',
      key: 'message',
      render: (_: unknown, record: OpsAlert) => (
        <div>
          <div style={{ fontWeight: 500 }}>
            {record.ruleName || record.metricCode}
            <span style={{ marginLeft: 8, color: 'rgba(0,0,0,0.45)' }}>
              {record.alertNo}
            </span>
          </div>
          <div style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12, marginTop: 4 }}>
            <Space size={16} wrap>
              <span>
                <Server size={12} /> {record.assetName || record.assetId}
              </span>
              <span>
                <Box size={12} /> {record.alertValue ?? '-'} / 阈值{' '}
                {record.threshold ?? '-'}
              </span>
              <span>
                <Clock size={12} /> 首次 {formatTime(record.firstTime)}
              </span>
            </Space>
          </div>
        </div>
      ),
    },
    {
      title: '域',
      dataIndex: 'domainCode',
      key: 'domainCode',
      width: 90,
      render: (domain: string) => (
        <Tag>{domainLabels[domain] || domain || '-'}</Tag>
      ),
    },
    {
      title: '时间',
      dataIndex: 'lastTime',
      key: 'lastTime',
      width: 150,
      render: (time: string) => (
        <Tooltip title={new Date(time).toLocaleString('zh-CN')}>
          <span>
            <Clock size={12} /> {formatTime(time)}
          </span>
        </Tooltip>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (status: number, record: OpsAlert) => {
        const cfg = statusConfig[status] || { color: 'default', text: status };
        return (
          <Tooltip title={record.ackBy ? `处理人 ${record.ackBy}` : undefined}>
            <Tag color={cfg.color} icon={status === 3 ? <CheckCheck size={12} /> : undefined}>
              {cfg.text}
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: '操作',
      key: 'action',
      width: 300,
      render: (_: unknown, record: OpsAlert) => (
        <Space>
          {record.status === 0 && access.canOpsAlertAck && (
            <Button type="link" size="small" onClick={() => handleAcknowledge(record)}>
              确认
            </Button>
          )}
          {(record.status === 0 || record.status === 1) && access.canOpsAlertAck && (
            <Popconfirm title="确认清除该告警？" onConfirm={() => handleClear(record)}>
              <Button type="link" size="small">
                清除
              </Button>
            </Popconfirm>
          )}
          {record.status === 2 && access.canOpsAlertAck && (
            <Popconfirm title="确认关闭该告警？" onConfirm={() => handleClose(record)}>
              <Button type="link" size="small">
                关闭
              </Button>
            </Popconfirm>
          )}
          <Button
            type="link"
            size="small"
            loading={convertingId === record.id}
            onClick={() => handleConvertToTicket(record)}
          >
            转为工单
          </Button>
          <Button type="link" size="small" onClick={() => openDetail(record)}>
            详情
          </Button>
          <Button type="link" size="small" onClick={() => openEvidence(record)}>
            证据
          </Button>
        </Space>
      ),
    },
  ];

  const selectedUnacked = alerts.filter(
    (item) => selectedRows.includes(item.id) && item.status === 0,
  ).length;
  const selectedUncleared = alerts.filter(
    (item) =>
      selectedRows.includes(item.id) && (item.status === 0 || item.status === 1),
  ).length;

  return (
    <PageContainer
      className={styles.alertCenterPage}
      extra={[
        <Button
          key="rules"
          icon={<Settings size={14} />}
          onClick={() => history.push('/ops/alert/rules')}
        >
          告警规则
        </Button>,
        <Button key="history" onClick={() => history.push('/ops/alert/history')}>
          历史记录
        </Button>,
      ]}
    >
      <Row gutter={16} className={styles.statsRow}>
        <Col xs={12} sm={6}>
          <Card className={`${styles.statCard} ${styles.critical}`}>
            <XCircle className={styles.statIcon} />
            <div className={styles.statValue}>{stats?.critical || 0}</div>
            <div className={styles.statLabel}>紧急告警</div>
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card className={`${styles.statCard} ${styles.error}`}>
            <AlertCircle className={styles.statIcon} />
            <div className={styles.statValue}>{stats?.major || 0}</div>
            <div className={styles.statLabel}>重大告警</div>
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card className={`${styles.statCard} ${styles.warning}`}>
            <AlertTriangle className={styles.statIcon} />
            <div className={styles.statValue}>{stats?.warning || 0}</div>
            <div className={styles.statLabel}>警告告警</div>
          </Card>
        </Col>
        <Col xs={12} sm={6}>
          <Card className={`${styles.statCard} ${styles.info}`}>
            <Info className={styles.statIcon} />
            <div className={styles.statValue}>{stats?.pending || 0}</div>
            <div className={styles.statLabel}>待处理</div>
          </Card>
        </Col>
      </Row>

      <Card
        title={
          <span>
            <Bell size={16} /> 告警列表 <Tag color="blue">告警记录</Tag>
          </span>
        }
        className={styles.alertList}
        extra={
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="告警号 / 设备"
              style={{ width: 180 }}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              onSearch={() => {
                setCurrent(1);
                fetchData();
              }}
            />
            <Select
              value={selectedLevel}
              onChange={(value) => {
                setCurrent(1);
                setSelectedLevel(value);
              }}
              style={{ width: 110 }}
              placeholder="告警级别"
              allowClear
            >
              <Select.Option value="critical">紧急</Select.Option>
              <Select.Option value="major">重大</Select.Option>
              <Select.Option value="warning">警告</Select.Option>
              <Select.Option value="info">提示</Select.Option>
            </Select>
            <Select
              value={selectedStatus}
              onChange={(value) => {
                setCurrent(1);
                setSelectedStatus(value);
              }}
              style={{ width: 110 }}
              placeholder="处理状态"
              allowClear
            >
              <Select.Option value="0">未确认</Select.Option>
              <Select.Option value="1">已确认</Select.Option>
              <Select.Option value="2">已清除</Select.Option>
              <Select.Option value="3">已关闭</Select.Option>
            </Select>
            {assetFilter && (
              <Tag
                closable
                color="purple"
                onClose={() => {
                  setAssetFilter('');
                  setCurrent(1);
                  history.replace('/ops/alert');
                }}
              >
                设备 {assetFilter}
              </Tag>
            )}
            {selectedUnacked > 0 && access.canOpsAlertAck && (
              <Button type="primary" onClick={() => batchHandle('ack')}>
                批量确认 ({selectedUnacked})
              </Button>
            )}
            {selectedUncleared > 0 && access.canOpsAlertAck && (
              <Button onClick={() => batchHandle('clear')}>
                批量清除 ({selectedUncleared})
              </Button>
            )}
            <Tooltip title={formatLastRefresh()}>
              <Button
                icon={<Clock size={14} />}
                onClick={() => fetchData()}
                size="small"
                type="text"
              >
                {formatLastRefresh()}
              </Button>
            </Tooltip>
          </Space>
        }
      >
        <Table
          loading={loading}
          columns={columns}
          dataSource={alerts}
          rowKey="id"
          rowSelection={{
            selectedRowKeys: selectedRows,
            onChange: (keys) => setSelectedRows(keys as number[]),
            getCheckboxProps: (record) => ({
              disabled: record.status >= 2,
            }),
          }}
          rowClassName={(record) =>
            record.status === 0 ? styles.unacknowledged : ''
          }
          pagination={{
            current,
            pageSize,
            total,
            showSizeChanger: true,
            showQuickJumper: true,
            onChange: (page, size) => {
              setCurrent(page);
              setPageSize(size);
            },
          }}
        />
      </Card>

      <Modal
        title="确认告警"
        open={ackModalVisible}
        onCancel={() => setAckModalVisible(false)}
        onOk={handleAckSubmit}
        confirmLoading={submitting}
      >
        {currentAlert && (
          <div>
            <p>
              <strong>告警：</strong>
              {currentAlert.ruleName || currentAlert.metricCode}（{currentAlert.alertNo}）
            </p>
            <p>
              <strong>设备：</strong>
              {currentAlert.assetName || currentAlert.assetId}
            </p>
            <p>
              <strong>时间：</strong>
              {new Date(currentAlert.lastTime).toLocaleString('zh-CN')}
            </p>
            <div style={{ marginTop: 16 }}>
              <p>
                <strong>处理备注：</strong>
              </p>
              <TextArea
                value={ackNotes}
                onChange={(event) => setAckNotes(event.target.value)}
                placeholder="请输入处理备注（可选）"
                rows={3}
              />
            </div>
          </div>
        )}
      </Modal>

      <Drawer
        title="告警详情"
        width={560}
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
      >
        {detail ? (
          <>
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="告警号">{detail.alertNo}</Descriptions.Item>
              <Descriptions.Item label="级别">
                <Tag color={levelConfig[detail.level]?.color}>
                  {levelConfig[detail.level]?.text || detail.level}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag color={statusConfig[detail.status]?.color}>
                  {statusConfig[detail.status]?.text}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="资产">
                {detail.assetName || detail.assetId}
              </Descriptions.Item>
              <Descriptions.Item label="规则">
                {detail.ruleCode || '-'} / {detail.ruleName || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="指标">
                {detail.metricCode}
              </Descriptions.Item>
              <Descriptions.Item label="当前值 / 阈值">
                {detail.alertValue ?? '-'} / {detail.threshold ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="首次发生">
                {detail.firstTime}
              </Descriptions.Item>
              <Descriptions.Item label="最后发生">
                {detail.lastTime}
              </Descriptions.Item>
              <Descriptions.Item label="确认人">
                {detail.ackBy || '-'}
              </Descriptions.Item>
            </Descriptions>

            {/* P1 核心：AI 智能摘要 Card */}
            <Card
              size="small"
              title={
                <Space size={8}>
                  <span>AI 智能摘要</span>
                  {aiDegraded && (
                    <Tag color="warning">LLM 降级 · 模板兜底</Tag>
                  )}
                </Space>
              }
              style={{ marginTop: 16 }}
              extra={
                <Button
                  type="primary"
                  size="small"
                  loading={aiLoading}
                  onClick={() => handleTriggerAISummary(detail)}
                >
                  {aiSummary ? '重新生成' : '触发 AI 摘要'}
                </Button>
              }
            >
              {aiLoading ? (
                <div style={{ textAlign: 'center', padding: '16px 0', color: 'rgba(0,0,0,0.45)' }}>
                  AI 正在分析告警上下文…
                </div>
              ) : aiError ? (
                <div style={{ color: '#cf1322', fontSize: 13 }}>
                  [AI-ERR] {aiError}
                </div>
              ) : aiSummary ? (
                <div style={{ fontSize: 13, lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>
                  {aiSummary}
                </div>
              ) : (
                <div style={{ color: 'rgba(0,0,0,0.45)', fontSize: 13 }}>
                  尚未生成 AI 摘要。点击右上角按钮触发 Agent（A1 路由 → A2 摘要），
                  后端会同时写入 agent_session 与 ops_event.summary。
                </div>
              )}
            </Card>

            <div style={{ marginTop: 16, fontWeight: 600 }}>状态流转</div>
            {detail.events.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Table
                size="small"
                style={{ marginTop: 8 }}
                rowKey="id"
                pagination={false}
                dataSource={detail.events}
                columns={[
                  { title: '事件', dataIndex: 'eventType', key: 'eventType' },
                  { title: '操作人', dataIndex: 'operator', key: 'operator' },
                  {
                    title: '时间',
                    dataIndex: 'createTime',
                    key: 'createTime',
                  },
                ]}
              />
            )}
          </>
        ) : (
          <div style={{ textAlign: 'center', padding: '40px 0' }}>
            <Clock size={20} /> 加载中…
          </div>
        )}
      </Drawer>

      <Drawer
        title="告警证据"
        width={640}
        open={evidenceOpen}
        onClose={() => setEvidenceOpen(false)}
      >
        {evidence ? (
          <>
            <Descriptions column={1} size="small" bordered>
              <Descriptions.Item label="动态基线">
                {evidence.baseline
                  ? `${evidence.baseline.median} · [${evidence.baseline.lower ?? '-'}, ${evidence.baseline.upper ?? '-'}] · ${evidence.baseline.bucketKey} · 样本 ${evidence.baseline.sampleCount} · 置信度 ${evidence.baseline.confidence}`
                  : '暂无动态基线'}
              </Descriptions.Item>
              <Descriptions.Item label="阈值口径">
                {evidence.threshold.ruleCode || '-'} {evidence.threshold.operator || ''}{' '}
                {evidence.threshold.value ?? '-'}（{evidence.threshold.source}）
              </Descriptions.Item>
              <Descriptions.Item label="当前灰度">
                {evidence.rollout.mode}（{evidence.rollout.source}）
              </Descriptions.Item>
            </Descriptions>
            <div style={{ marginTop: 16, fontWeight: 600 }}>根因推测（拓扑 RCA）</div>
            {!evidence.rca || evidence.rca.top3.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={evidence.rca ? '未找到可解释的上游候选' : '诊断服务不可用'}
              />
            ) : (
              <>
                <div style={{ marginTop: 6, fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
                  证据完整率 {(evidence.rca.evidenceCompleteRate * 100).toFixed(0)}% · 候选{' '}
                  {evidence.rca.evaluated} 个
                </div>
                {evidence.rca.top3.map((item) => (
                  <div key={item.assetId} style={{ padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
                    <Space wrap>
                      <Tag color="blue">#{item.rank}</Tag>
                      <span style={{ fontWeight: 500 }}>{item.assetName}</span>
                      <Tag>{(item.score * 100).toFixed(1)} 分</Tag>
                      <Tag>{item.hops === 0 ? '自身' : `上游 ${item.hops} 跳`}</Tag>
                    </Space>
                    <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)', marginTop: 4 }}>
                      {item.reason}
                    </div>
                  </div>
                ))}
              </>
            )}
            <div style={{ marginTop: 16, fontWeight: 600 }}>业务影响</div>
            {!evidence.impact ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="影响分析不可用" />
            ) : (
              <>
                <Descriptions column={3} size="small" style={{ marginTop: 6 }}>
                  <Descriptions.Item label="等级">
                    <Tag color={evidence.impact.level === 'critical' ? 'red' : 'orange'}>
                      {evidence.impact.level}
                    </Tag>
                  </Descriptions.Item>
                  <Descriptions.Item label="资产">
                    {evidence.impact.affectedCount}
                  </Descriptions.Item>
                  <Descriptions.Item label="服务/租户">
                    {evidence.impact.serviceCount}/{evidence.impact.tenantCount}
                  </Descriptions.Item>
                </Descriptions>
                {evidence.impact.services.length === 0 ? (
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未命中业务服务映射" />
                ) : (
                  <Table
                    size="small"
                    style={{ marginTop: 8 }}
                    rowKey="serviceCode"
                    pagination={false}
                    dataSource={evidence.impact.services}
                    columns={[
                      { title: '服务', dataIndex: 'serviceName', key: 'serviceName' },
                      { title: '编码', dataIndex: 'serviceCode', key: 'serviceCode' },
                      { title: '关键度', dataIndex: 'criticality', key: 'criticality' },
                      { title: '跳数', dataIndex: 'hops', key: 'hops' },
                    ]}
                  />
                )}
              </>
            )}
            <div style={{ marginTop: 16, fontWeight: 600 }}>关联异常</div>
            {evidence.anomalies.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Table
                size="small"
                style={{ marginTop: 8 }}
                rowKey="anomalyNo"
                pagination={false}
                dataSource={evidence.anomalies}
                columns={[
                  { title: '异常号', dataIndex: 'anomalyNo', key: 'anomalyNo' },
                  { title: '级别', dataIndex: 'severity', key: 'severity' },
                  { title: '观测值', dataIndex: 'observedValue', key: 'observedValue' },
                  { title: '基线', dataIndex: 'baselineValue', key: 'baselineValue' },
                  { title: 'z', dataIndex: 'zScore', key: 'zScore' },
                  { title: '持续(s)', dataIndex: 'durationSec', key: 'durationSec' },
                ]}
              />
            )}
            <div style={{ marginTop: 16, fontWeight: 600 }}>邻接告警（±15 分钟）</div>
            {evidence.neighbors.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Table
                size="small"
                style={{ marginTop: 8 }}
                rowKey="id"
                pagination={false}
                dataSource={evidence.neighbors}
                columns={[
                  { title: '告警号', dataIndex: 'alertNo', key: 'alertNo' },
                  { title: '级别', dataIndex: 'level', key: 'level' },
                  { title: '关系', dataIndex: 'relation', key: 'relation' },
                  { title: '最后发生', dataIndex: 'lastTime', key: 'lastTime' },
                ]}
              />
            )}
            <div style={{ marginTop: 16, fontWeight: 600 }}>相似案例</div>
            {evidence.similarCases.length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              evidence.similarCases.map((item) => (
                <div key={item.id} style={{ padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
                  <Space>
                    <Tag>{item.knowledgeType}</Tag>
                    <span>{item.title}</span>
                  </Space>
                  <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)', marginTop: 4 }}>
                    {item.snippet}
                  </div>
                </div>
              ))
            )}
          </>
        ) : (
          <div style={{ textAlign: 'center', padding: '40px 0' }}>
            <Clock size={20} /> 加载中…
          </div>
        )}
      </Drawer>
    </PageContainer>
  );
};

export default AlertCenter;
