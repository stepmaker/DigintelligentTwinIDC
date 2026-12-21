import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Col,
  Row,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import dayjs from 'dayjs';
import { Download } from 'lucide-react';
import { useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  ENTITY_TYPE_OPTIONS,
  ITOP_CLASS_OPTIONS,
  QUALITY_STATUS_OPTIONS,
  QUALITY_STATUS_COLORS,
  exportLedger,
  getLedger,
  getLedgerStats,
  type LedgerStats,
} from '@/services/governance/service';
import type { AssetLedgerRow, LedgerQuery } from '@/services/governance/types';

const ENTITY_TYPE_LABEL: Record<string, { label: string; color: string }> = {
  datacenter: { label: '数据中心', color: 'geekblue' },
  cabinet: { label: '机柜', color: 'purple' },
  device: { label: '服务器', color: 'blue' },
  network: { label: '网络设备', color: 'cyan' },
  connection: { label: '连接', color: 'magenta' },
};

const QUALITY_TAG: Record<string, { color: string; text: string }> = {
  unchecked: { color: 'default', text: '未校验' },
  pass: { color: 'green', text: '通过' },
  warn: { color: 'orange', text: '告警' },
  fail: { color: 'red', text: '失败' },
};

const SERVICE_STATUS_LABEL: Record<string, string> = {
  online: '在线',
  offline: '离线',
  warning: '告警',
  error: '错误',
  unknown: '未知',
  healthy: '健康',
  unhealthy: '异常',
};

interface LedgerSort {
  [key: string]: 'ascend' | 'descend' | null;
}

function buildSort(sort: LedgerSort): Pick<LedgerQuery, 'sortField' | 'sortOrder'> {
  const field = Object.keys(sort || {}).find((key) => sort[key]);
  if (!field) return {};
  return {
    sortField: field,
    sortOrder: sort[field] === 'ascend' ? 'asc' : 'desc',
  };
}

const ServiceLedger: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canExport = hasPerm(PERMISSIONS.GOVERNANCE_EXPORT);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const queryRef = useRef<LedgerQuery>({});
  const [exporting, setExporting] = useState(false);
  const [stats, setStats] = useState<LedgerStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<string>('all');

  const loadStats = async () => {
    setStatsLoading(true);
    try {
      const data = await getLedgerStats();
      setStats(data);
    } catch {
      setStats(null);
    } finally {
      setStatsLoading(false);
    }
  };

  useState(() => {
    loadStats();
  });

  const handleExport = async () => {
    const filters: LedgerQuery = { ...queryRef.current };
    delete filters.page;
    delete filters.pageSize;
    setExporting(true);
    try {
      const blob = await exportLedger(filters);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `台账_${dayjs().format('YYYYMMDDHHmm')}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      message.success('台账已导出');
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const columns: ProColumns<AssetLedgerRow>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '资产编码 / 名称 / 序列号 / IP' },
    },
    {
      title: '实体类型',
      dataIndex: 'entityType',
      width: 110,
      valueType: 'select',
      fieldProps: { options: ENTITY_TYPE_OPTIONS },
      render: (_, record) => {
        const meta = ENTITY_TYPE_LABEL[record.entityType] || {
          label: record.entityType,
          color: 'blue',
        };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: 'iTop 类',
      dataIndex: 'itopClass',
      width: 140,
      valueType: 'select',
      fieldProps: { options: ITOP_CLASS_OPTIONS },
      render: (_, record) => record.itopClass || '-',
    },
    {
      title: '数据中心',
      dataIndex: 'datacenterCode',
      width: 150,
      fieldProps: { placeholder: '精确匹配' },
      render: (_, record) => record.datacenterCode || '-',
    },
    {
      title: '机柜',
      dataIndex: 'cabinetCode',
      width: 150,
      fieldProps: { placeholder: '精确匹配' },
      render: (_, record) => record.cabinetCode || '-',
    },
    {
      title: '质量状态',
      dataIndex: 'qualityStatus',
      width: 110,
      valueType: 'select',
      fieldProps: { options: QUALITY_STATUS_OPTIONS },
      render: (_, record) => {
        const tag = QUALITY_TAG[record.qualityStatus] || {
          color: 'default',
          text: record.qualityStatus || '-',
        };
        return <Tag color={tag.color}>{tag.text}</Tag>;
      },
    },
    {
      title: '资产名称',
      dataIndex: 'assetName',
      width: 160,
      sorter: true,
      hideInSearch: true,
      render: (_, record) => record.assetName || '-',
    },
    {
      title: '资产编码',
      dataIndex: 'assetCode',
      width: 160,
      copyable: true,
      sorter: true,
      hideInSearch: true,
      render: (_, record) => record.assetCode || '-',
    },
    {
      title: '序列号',
      dataIndex: 'serialNumber',
      width: 160,
      hideInSearch: true,
      render: (_, record) => record.serialNumber || '-',
    },
    {
      title: '管理 IP',
      dataIndex: 'managementIp',
      width: 130,
      hideInSearch: true,
      render: (_, record) => record.managementIp || '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      hideInSearch: true,
      render: (_, record) => record.status ? SERVICE_STATUS_LABEL[record.status] ?? record.status : '-',
    },
    {
      title: '负责人',
      dataIndex: 'owner',
      width: 110,
      hideInSearch: true,
      render: (_, record) => record.owner || '-',
    },
    {
      title: '最近同步',
      dataIndex: 'lastSyncTime',
      width: 170,
      sorter: true,
      hideInSearch: true,
      render: (_, record) => record.lastSyncTime || '-',
    },
  ];

  const typeTabs = [
    { key: 'all', label: '全部资产' },
    ...ENTITY_TYPE_OPTIONS.map((opt) => ({
      key: opt.value,
      label: `${opt.label} ${stats?.byEntityType[opt.value] || 0}`,
    })),
  ];

  // 机房聚合行
  const dcAggRows = stats
    ? Object.entries(stats.byDatacenter)
        .sort((a, b) => b[1] - a[1])
        .map(([dc, count]) => ({
          datacenterCode: dc,
          total: count,
          cabinets: Object.entries(stats.byCabinet)
            .filter(([cab]) => cab.startsWith(dc))
            .length,
          passRate:
            count > 0
              ? `${(
                  ((stats.byQuality.pass || 0) / Math.max(stats.total, 1)) *
                  100
                ).toFixed(1)}%`
              : '-',
        }))
    : [];

  // iTop 类聚合行
  const classAggRows = stats
    ? Object.entries(stats.byItopClass)
        .sort((a, b) => b[1] - a[1])
        .map(([cls, count]) => ({
          itopClass: cls,
          total: count,
          qualityPass: stats.byQuality.pass || 0,
          qualityWarn: stats.byQuality.warn || 0,
          qualityFail: stats.byQuality.fail || 0,
        }))
    : [];

  const handleTabChange = (key: string) => {
    setActiveTab(key);
    actionRef.current?.reload();
  };

  return (
    <PageContainer subTitle="统一查看采集归一化后的资产台账，支持筛选、排序、聚合与 CSV 导出">
      {/* 统计概览 */}
      <Card size="small" style={{ marginBottom: 16 }} loading={statsLoading}>
        <Row gutter={[16, 16]}>
          <Col xs={12} sm={6}>
            <Statistic
              title="资产总数"
              value={stats?.total || 0}
              valueStyle={{ color: '#1677ff' }}
            />
          </Col>
          <Col xs={12} sm={6}>
            <Statistic
              title="质量通过"
              value={stats?.byQuality.pass || 0}
              valueStyle={{ color: '#52c41a' }}
            />
          </Col>
          <Col xs={12} sm={6}>
            <Statistic
              title="告警资产"
              value={stats?.byQuality.warn || 0}
              valueStyle={{ color: '#faad14' }}
            />
          </Col>
          <Col xs={12} sm={6}>
            <Statistic
              title="质量失败"
              value={stats?.byQuality.fail || 0}
              valueStyle={{ color: '#ff4d4f' }}
            />
          </Col>
        </Row>
      </Card>

      {/* 机房聚合视图 */}
      {dcAggRows.length > 0 && (
        <Card size="small" title="机房资产分布" style={{ marginBottom: 16 }} loading={statsLoading}>
          <Row gutter={[8, 8]}>
            {dcAggRows.map((row) => (
              <Col key={row.datacenterCode} xs={12} sm={8} md={6}>
                <Space direction="vertical" size={2} style={{ width: '100%' }}>
                  <Typography.Text strong>{row.datacenterCode}</Typography.Text>
                  <Space size={4}>
                    <Tag color="blue">{row.total} 项</Tag>
                    <Tag color="purple">{row.cabinets} 机柜</Tag>
                  </Space>
                </Space>
              </Col>
            ))}
          </Row>
        </Card>
      )}

      {/* iTop 类聚合 */}
      {classAggRows.length > 0 && (
        <Card size="small" title="iTop 类资产分布" style={{ marginBottom: 16 }} loading={statsLoading}>
          <Row gutter={[8, 8]}>
            {classAggRows.map((row) => (
              <Col key={row.itopClass} xs={12} sm={8} md={6}>
                <Space direction="vertical" size={2} style={{ width: '100%' }}>
                  <Typography.Text strong>{row.itopClass}</Typography.Text>
                  <Tag color="cyan">{row.total} 项</Tag>
                </Space>
              </Col>
            ))}
          </Row>
        </Card>
      )}

      {/* 实体类型 Tabs + 详细台账 */}
      <Card size="small" style={{ marginBottom: 16 }}>
        <Tabs items={typeTabs} activeKey={activeTab} onChange={handleTabChange} size="small" />
      </Card>

      <ProTable<AssetLedgerRow, LedgerQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="资产台账"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params, sort) => {
          const query: LedgerQuery = {
            page: params.current,
            pageSize: params.pageSize,
            keyword: params.keyword,
            entityType: activeTab !== 'all' ? activeTab : params.entityType,
            itopClass: params.itopClass,
            datacenterCode: params.datacenterCode,
            cabinetCode: params.cabinetCode,
            qualityStatus: params.qualityStatus,
            ...buildSort(sort as LedgerSort),
          };
          queryRef.current = query;
          try {
            const result = await getLedger(query);
            // 每次查询后刷新统计
            loadStats();
            return { data: result.list, total: result.total, success: true };
          } catch (error) {
            message.error((error as Error).message);
            return { data: [], total: 0, success: false };
          }
        }}
        toolBarRender={() => [
          canExport ? (
            <Button
              key="export"
              type="primary"
              icon={<Download size={16} />}
              loading={exporting}
              onClick={handleExport}
            >
              导出 CSV
            </Button>
          ) : null,
        ]}
      />
      {canExport ? null : (
        <Typography.Text type="secondary">
          当前角色无导出权限，如需导出台账请联系管理员。
        </Typography.Text>
      )}
    </PageContainer>
  );
};

export default ServiceLedger;
