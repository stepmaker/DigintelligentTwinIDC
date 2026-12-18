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
import { FileDiff, Network, Radar, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  auditBackup,
  createConfigChange,
  discoverNetwork,
  getConfigChanges,
  getNetworkBackups,
  getNetworkLinks,
  getNetworkNodes,
  getNetworkPorts,
  reviewConfigChange,
  type NetworkBackup,
  type NetworkConfigChange,
  type NetworkLink,
  type NetworkNode,
  type NetworkPort,
} from '@/services/ops/network';
import {
  OPS_LEVEL_LABELS,
  OPS_STATUS_LABELS,
  OPS_TYPE_LABELS,
  opsLabel,
} from '../labels';

const statusColor: Record<string, string> = {
  up: 'green',
  down: 'red',
  unknown: 'default',
  success: 'green',
  failed: 'red',
};

const formatTime = (time: string | null) =>
  time ? new Date(time).toLocaleString('zh-CN') : '-';

const riskColor: Record<string, string> = {
  info: 'blue',
  warning: 'orange',
  major: 'red',
};

const changeStatusMap: Record<string, { color: string; text: string }> = {
  recorded: { color: 'processing', text: '待复核' },
  reviewed: { color: 'green', text: '已复核' },
  ignored: { color: 'default', text: '已忽略' },
};

const NetworkPage: React.FC = () => {
  const access = useAccess();
  const [activeTab, setActiveTab] = useState('nodes');
  const [keyword, setKeyword] = useState('');
  const [discovering, setDiscovering] = useState(false);

  const [nodeLoading, setNodeLoading] = useState(true);
  const [nodes, setNodes] = useState<NetworkNode[]>([]);
  const [nodeTotal, setNodeTotal] = useState(0);
  const [nodePage, setNodePage] = useState(1);
  const [nodeStatus, setNodeStatus] = useState('');
  const [downCount, setDownCount] = useState(0);

  const [portLoading, setPortLoading] = useState(true);
  const [ports, setPorts] = useState<NetworkPort[]>([]);
  const [portTotal, setPortTotal] = useState(0);
  const [portPage, setPortPage] = useState(1);
  const [portStatus, setPortStatus] = useState('');

  const [linkLoading, setLinkLoading] = useState(true);
  const [links, setLinks] = useState<NetworkLink[]>([]);
  const [linkTotal, setLinkTotal] = useState(0);
  const [linkPage, setLinkPage] = useState(1);

  const [backupLoading, setBackupLoading] = useState(true);
  const [backups, setBackups] = useState<NetworkBackup[]>([]);
  const [backupTotal, setBackupTotal] = useState(0);
  const [backupPage, setBackupPage] = useState(1);

  const [ccLoading, setCcLoading] = useState(true);
  const [changes, setChanges] = useState<NetworkConfigChange[]>([]);
  const [ccTotal, setCcTotal] = useState(0);
  const [ccPage, setCcPage] = useState(1);
  const [ccStatus, setCcStatus] = useState('');
  const [ccRisk, setCcRisk] = useState('');
  const [ccSummary, setCcSummary] = useState({
    unreviewedCount: 0,
    highRiskCount: 0,
  });
  const [ccModalOpen, setCcModalOpen] = useState(false);
  const [ccSubmitting, setCcSubmitting] = useState(false);
  const [ccForm] = Form.useForm();

  const pageSize = 10;

  const fetchNodes = useCallback(async () => {
    setNodeLoading(true);
    try {
      const res = await getNetworkNodes({
        page: nodePage,
        pageSize,
        status: nodeStatus || undefined,
        keyword: keyword || undefined,
      });
      setNodes(res.list);
      setNodeTotal(res.total);
      setDownCount(res.downCount);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setNodeLoading(false);
    }
  }, [nodePage, nodeStatus, keyword]);

  const fetchPorts = useCallback(async () => {
    setPortLoading(true);
    try {
      const res = await getNetworkPorts({
        page: portPage,
        pageSize,
        operStatus: portStatus || undefined,
        keyword: keyword || undefined,
      });
      setPorts(res.list);
      setPortTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setPortLoading(false);
    }
  }, [portPage, portStatus, keyword]);

  const fetchLinks = useCallback(async () => {
    setLinkLoading(true);
    try {
      const res = await getNetworkLinks({ page: linkPage, pageSize });
      setLinks(res.list);
      setLinkTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setLinkLoading(false);
    }
  }, [linkPage]);

  const fetchBackups = useCallback(async () => {
    setBackupLoading(true);
    try {
      const res = await getNetworkBackups({ page: backupPage, pageSize });
      setBackups(res.list);
      setBackupTotal(res.total);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setBackupLoading(false);
    }
  }, [backupPage]);

  const fetchConfigChanges = useCallback(async () => {
    setCcLoading(true);
    try {
      const res = await getConfigChanges({
        page: ccPage,
        pageSize,
        status: ccStatus || undefined,
        riskLevel: ccRisk || undefined,
        keyword: keyword || undefined,
      });
      setChanges(res.list);
      setCcTotal(res.total);
      setCcSummary(res.summary);
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setCcLoading(false);
    }
  }, [ccPage, ccStatus, ccRisk, keyword]);

  useEffect(() => {
    fetchNodes();
  }, [fetchNodes]);

  useEffect(() => {
    fetchPorts();
  }, [fetchPorts]);

  useEffect(() => {
    fetchLinks();
  }, [fetchLinks]);

  useEffect(() => {
    fetchBackups();
  }, [fetchBackups]);

  useEffect(() => {
    fetchConfigChanges();
  }, [fetchConfigChanges]);

  const openCcModal = () => {
    ccForm.setFieldsValue({ changeType: 'config', riskLevel: 'info', status: 'recorded' });
    setCcModalOpen(true);
  };

  const submitConfigChange = async () => {
    const values = await ccForm.validateFields();
    setCcSubmitting(true);
    try {
      await createConfigChange(values);
      message.success('配置变更已登记');
      setCcModalOpen(false);
      ccForm.resetFields();
      fetchConfigChanges();
    } catch (error) {
      message.error((error as Error).message || '加载失败');
    } finally {
      setCcSubmitting(false);
    }
  };

  const handleReview = async (
    record: NetworkConfigChange,
    status: 'reviewed' | 'ignored',
  ) => {
    await reviewConfigChange(record.id, status);
    message.success(status === 'reviewed' ? '变更已复核' : '变更已忽略');
    fetchConfigChanges();
  };

  const handleAudit = async (record: NetworkBackup) => {
    try {
      await auditBackup(record.id);
      message.success('已生成配置变更审计记录');
      fetchConfigChanges();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const handleDiscover = async () => {
    setDiscovering(true);
    try {
      const res = await discoverNetwork();
      message.success(`拓扑发现完成，新增/更新 ${res.discoveredCount} 条链路`);
      fetchLinks();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setDiscovering(false);
    }
  };

  const nodeColumns = [
    {
      title: '网络节点',
      key: 'node',
      render: (_: unknown, record: NetworkNode) => (
        <div>
          <div style={{ fontWeight: 500 }}>
            {record.assetName || record.assetId}
          </div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.vendor || '-'} {record.model || ''}
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'nodeType',
      key: 'nodeType',
      width: 110,
      render: (value: string | null) => (
        <Tag>{opsLabel(value, OPS_TYPE_LABELS)}</Tag>
      ),
    },
    {
      title: '管理 IP',
      dataIndex: 'managementIp',
      key: 'managementIp',
      width: 150,
      render: (value: string | null) => value || '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: string | null) => (
        <Tag color={statusColor[value || ''] || 'default'}>
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
      ),
    },
    {
      title: '采集时间',
      dataIndex: 'collectTime',
      key: 'collectTime',
      width: 180,
      render: formatTime,
    },
  ];

  const portColumns = [
    {
      title: '设备 / 端口',
      key: 'port',
      render: (_: unknown, record: NetworkPort) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.portName || '-'}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.assetName || record.assetId}
          </div>
        </div>
      ),
    },
    {
      title: '管理 / 运行',
      key: 'status',
      width: 150,
      render: (_: unknown, record: NetworkPort) => (
        <Space size={4}>
          <Tag>{opsLabel(record.adminStatus, OPS_STATUS_LABELS)}</Tag>
          <Tag color={statusColor[record.operStatus || ''] || 'default'}>
            {opsLabel(record.operStatus, OPS_STATUS_LABELS)}
          </Tag>
        </Space>
      ),
    },
    {
      title: '速率 (Mbps)',
      dataIndex: 'speedMbps',
      key: 'speedMbps',
      width: 110,
      render: (value: number | null) => value ?? '-',
    },
    {
      title: '收发错包',
      key: 'errors',
      width: 110,
      render: (_: unknown, record: NetworkPort) => (
        <span>
          {record.inErrors ?? 0} / {record.outErrors ?? 0}
        </span>
      ),
    },
    {
      title: '采集时间',
      dataIndex: 'collectTime',
      key: 'collectTime',
      width: 180,
      render: formatTime,
    },
  ];

  const linkColumns = [
    {
      title: 'A 端',
      key: 'a',
      render: (_: unknown, record: NetworkLink) => (
        <div>
          <div>{record.aAssetName || record.aAssetId}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.aPort || '-'}
          </div>
        </div>
      ),
    },
    {
      title: 'B 端',
      key: 'b',
      render: (_: unknown, record: NetworkLink) => (
        <div>
          <div>{record.bAssetName || record.bAssetId}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.bPort || '-'}
          </div>
        </div>
      ),
    },
    {
      title: '类型',
      dataIndex: 'linkType',
      key: 'linkType',
      width: 100,
      render: (value: string | null) => (
        <Tag>{opsLabel(value, OPS_TYPE_LABELS)}</Tag>
      ),
    },
    {
      title: '带宽 (Mbps)',
      dataIndex: 'bandwidthMbps',
      key: 'bandwidthMbps',
      width: 120,
      render: (value: number | null) => value ?? '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: string | null) => (
        <Tag color={statusColor[value || ''] || 'default'}>
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
      ),
    },
    {
      title: '发现时间',
      dataIndex: 'discoverTime',
      key: 'discoverTime',
      width: 180,
      render: formatTime,
    },
  ];

  const backupColumns = [
    {
      title: '设备',
      key: 'asset',
      render: (_: unknown, record: NetworkBackup) => (
        <div>
          <div style={{ fontWeight: 500 }}>
            {record.assetName || record.assetId}
          </div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.filePath || '-'}
          </div>
        </div>
      ),
    },
    {
      title: '版本',
      dataIndex: 'version',
      key: 'version',
      width: 100,
      render: (value: string | null) => value || '-',
    },
    {
      title: '大小 (B)',
      dataIndex: 'sizeBytes',
      key: 'sizeBytes',
      width: 120,
      render: (value: number | null) => value ?? '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 90,
      render: (value: string | null) => (
        <Tag color={statusColor[value || ''] || 'default'}>
          {opsLabel(value, OPS_STATUS_LABELS)}
        </Tag>
      ),
    },
    {
      title: '备份时间',
      dataIndex: 'backupTime',
      key: 'backupTime',
      width: 180,
      render: formatTime,
    },
    {
      title: '操作',
      key: 'action',
      width: 110,
      render: (_: unknown, record: NetworkBackup) => (
        <Button
          type="link"
          size="small"
          disabled={!access.canOpsWrite}
          onClick={() => handleAudit(record)}
        >
          生成审计
        </Button>
      ),
    },
  ];

  const changeColumns = [
    {
      title: '变更单',
      key: 'change',
      render: (_: unknown, record: NetworkConfigChange) => (
        <div>
          <div style={{ fontWeight: 500 }}>{record.changeNo}</div>
          <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.assetName || record.assetId}
          </div>
        </div>
      ),
    },
    {
      title: '版本',
      key: 'version',
      width: 130,
      render: (_: unknown, record: NetworkConfigChange) => (
        <span style={{ fontSize: 12 }}>
          {record.versionFrom || '-'} → {record.versionTo || '-'}
        </span>
      ),
    },
    {
      title: '类型',
      dataIndex: 'changeType',
      key: 'changeType',
      width: 100,
      render: (value: string) => (
        <Tag>{opsLabel(value, OPS_TYPE_LABELS)}</Tag>
      ),
    },
    {
      title: '风险',
      dataIndex: 'riskLevel',
      key: 'riskLevel',
      width: 90,
      render: (value: string) => (
        <Tag color={riskColor[value] || 'default'}>
          {opsLabel(value, OPS_LEVEL_LABELS)}
        </Tag>
      ),
    },
    {
      title: '变更摘要',
      dataIndex: 'diffSummary',
      key: 'diffSummary',
      ellipsis: true,
      render: (value: string | null) => value || '-',
    },
    {
      title: '变更时间',
      dataIndex: 'changeTime',
      key: 'changeTime',
      width: 170,
      render: formatTime,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (value: string) => {
        const config = changeStatusMap[value] || {
          color: 'default',
          text: value,
        };
        return <Tag color={config.color}>{config.text}</Tag>;
      },
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      render: (_: unknown, record: NetworkConfigChange) =>
        record.status === 'recorded' ? (
          <Space size={4}>
            <Button
              type="link"
              size="small"
              disabled={!access.canOpsWrite}
              onClick={() => handleReview(record, 'reviewed')}
            >
              复核
            </Button>
            <Button
              type="link"
              size="small"
              danger
              disabled={!access.canOpsWrite}
              onClick={() => handleReview(record, 'ignored')}
            >
              忽略
            </Button>
          </Space>
        ) : (
          <span style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)' }}>
            {record.reviewBy || '-'}
          </span>
        ),
    },
  ];

  return (
    <PageContainer
      header={{
        title: '网络运维',
        subTitle: (
          <Space size={8}>
            <Tag color="blue">网络设备</Tag>
            <Tag color="blue">网络链路</Tag>
            <Tag color="blue">配置备份</Tag>
            <Tag color="blue">配置变更</Tag>
          </Space>
        ),
      }}
      extra={[
        <Button
          key="discover"
          icon={<Radar size={14} />}
          loading={discovering}
          disabled={!access.canOpsExecute}
          onClick={handleDiscover}
        >
          LLDP 发现
        </Button>,
        <Button
          key="refresh"
          icon={<RefreshCw size={14} />}
          onClick={() => {
            if (activeTab === 'nodes') fetchNodes();
            else if (activeTab === 'ports') fetchPorts();
            else if (activeTab === 'links') fetchLinks();
            else if (activeTab === 'changes') fetchConfigChanges();
            else fetchBackups();
          }}
        >
          刷新
        </Button>,
      ]}
    >
      <Card>
        <Input.Search
          allowClear
          placeholder="设备名称 / 资产 ID / 管理 IP"
          style={{ width: 300, marginBottom: 16 }}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          onSearch={() => {
            setNodePage(1);
            setPortPage(1);
          }}
        />
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'nodes',
              label: (
                <span>
                  <Network size={14} /> 网络节点
                  {downCount > 0 ? `（${downCount} 离线）` : ''}
                </span>
              ),
              children: (
                <>
                  <Space style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="节点状态"
                      value={nodeStatus || undefined}
                      onChange={(value) => {
                        setNodePage(1);
                        setNodeStatus(value || '');
                      }}
                    >
                      <Select.Option value="up">在线</Select.Option>
                      <Select.Option value="down">离线</Select.Option>
                      <Select.Option value="unknown">未知</Select.Option>
                    </Select>
                  </Space>
                  <Table
                    loading={nodeLoading}
                    columns={nodeColumns}
                    dataSource={nodes}
                    rowKey="id"
                    pagination={{
                      current: nodePage,
                      pageSize,
                      total: nodeTotal,
                      showTotal: (count) => `共 ${count} 个节点`,
                      onChange: setNodePage,
                    }}
                  />
                </>
              ),
            },
            {
              key: 'ports',
              label: '网络端口',
              children: (
                <>
                  <Space style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 140 }}
                      placeholder="运行状态"
                      value={portStatus || undefined}
                      onChange={(value) => {
                        setPortPage(1);
                        setPortStatus(value || '');
                      }}
                    >
                      <Select.Option value="up">up</Select.Option>
                      <Select.Option value="down">down</Select.Option>
                    </Select>
                  </Space>
                  <Table
                    loading={portLoading}
                    columns={portColumns}
                    dataSource={ports}
                    rowKey="id"
                    pagination={{
                      current: portPage,
                      pageSize,
                      total: portTotal,
                      showTotal: (count) => `共 ${count} 个端口`,
                      onChange: setPortPage,
                    }}
                  />
                </>
              ),
            },
            {
              key: 'links',
              label: '网络链路',
              children: (
                <Table
                  loading={linkLoading}
                  columns={linkColumns}
                  dataSource={links}
                  rowKey="id"
                  pagination={{
                    current: linkPage,
                    pageSize,
                    total: linkTotal,
                    showTotal: (count) => `共 ${count} 条链路`,
                    onChange: setLinkPage,
                  }}
                />
              ),
            },
            {
              key: 'backups',
              label: '配置备份',
              children: (
                <Table
                  loading={backupLoading}
                  columns={backupColumns}
                  dataSource={backups}
                  rowKey="id"
                  pagination={{
                    current: backupPage,
                    pageSize,
                    total: backupTotal,
                    showTotal: (count) => `共 ${count} 份`,
                    onChange: setBackupPage,
                  }}
                />
              ),
            },
            {
              key: 'changes',
              label: (
                <span>
                  <FileDiff size={14} /> 配置变更
                  {ccSummary.unreviewedCount > 0
                    ? `（${ccSummary.unreviewedCount} 待复核）`
                    : ''}
                </span>
              ),
              children: (
                <>
                  <Space wrap style={{ marginBottom: 16 }}>
                    <Select
                      allowClear
                      style={{ width: 130 }}
                      placeholder="复核状态"
                      value={ccStatus || undefined}
                      onChange={(value) => {
                        setCcPage(1);
                        setCcStatus(value || '');
                      }}
                    >
                      <Select.Option value="recorded">待复核</Select.Option>
                      <Select.Option value="reviewed">已复核</Select.Option>
                      <Select.Option value="ignored">已忽略</Select.Option>
                    </Select>
                    <Select
                      allowClear
                      style={{ width: 130 }}
                      placeholder="风险等级"
                      value={ccRisk || undefined}
                      onChange={(value) => {
                        setCcPage(1);
                        setCcRisk(value || '');
                      }}
                    >
                      <Select.Option value="info">info</Select.Option>
                      <Select.Option value="warning">warning</Select.Option>
                      <Select.Option value="major">major</Select.Option>
                    </Select>
                    {ccSummary.highRiskCount > 0 && (
                      <Tag color="red">{ccSummary.highRiskCount} 条高风险</Tag>
                    )}
                    <Button
                      type="primary"
                      disabled={!access.canOpsWrite}
                      onClick={openCcModal}
                    >
                      登记变更
                    </Button>
                  </Space>
                  <Table
                    loading={ccLoading}
                    columns={changeColumns}
                    dataSource={changes}
                    rowKey="id"
                    pagination={{
                      current: ccPage,
                      pageSize,
                      total: ccTotal,
                      showTotal: (count) => `共 ${count} 条变更`,
                      onChange: setCcPage,
                    }}
                  />
                </>
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title="登记配置变更"
        open={ccModalOpen}
        confirmLoading={ccSubmitting}
        onOk={submitConfigChange}
        onCancel={() => setCcModalOpen(false)}
        destroyOnClose
      >
        <Form form={ccForm} layout="vertical">
          <Form.Item
            name="assetId"
            label="设备资产 ID"
            rules={[{ required: true, message: '请输入资产 ID' }]}
          >
            <Input placeholder="如 SW-CORE-01" />
          </Form.Item>
          <Form.Item name="changeType" label="变更类型">
            <Select>
              <Select.Option value="config">配置</Select.Option>
              <Select.Option value="acl">ACL</Select.Option>
              <Select.Option value="route">路由</Select.Option>
              <Select.Option value="firmware">固件</Select.Option>
            </Select>
          </Form.Item>
          <Form.Item name="versionFrom" label="变更前版本">
            <Input placeholder="选填" />
          </Form.Item>
          <Form.Item name="versionTo" label="变更后版本">
            <Input placeholder="选填" />
          </Form.Item>
          <Form.Item name="riskLevel" label="风险等级">
            <Select>
              <Select.Option value="info">info</Select.Option>
              <Select.Option value="warning">warning</Select.Option>
              <Select.Option value="major">major</Select.Option>
            </Select>
          </Form.Item>
          <Form.Item name="diffSummary" label="变更摘要">
            <Input.TextArea rows={3} placeholder="如新增 ACL 规则 / 修改接口描述" />
          </Form.Item>
          <Form.Item name="changedBy" label="变更人">
            <Input placeholder="选填" />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default NetworkPage;
