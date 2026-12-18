import { PageContainer } from '@ant-design/pro-components';
import {
  Alert,
  Button,
  Card,
  Dropdown,
  Input,
  message,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
} from 'antd';
import type { MenuProps, TableColumnsType } from 'antd';
import {
  BatteryCharging,
  Building2,
  Download,
  Edit3,
  Network,
  Plus,
  RotateCcw,
  Server,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import {
  buildStandardTemplate,
  createDataStandard,
  DATA_STANDARD_CATEGORIES,
  DATA_STANDARD_DOMAINS,
  DATA_STANDARD_TYPES,
  deleteDataStandard,
  deleteDataStandards,
  downloadTextFile,
  getDataStandardDomainLabel,
  getDataStandards,
  isCodeTaken,
  PERMISSIONS,
  setDataStandardEnabled,
  standardsToCsv,
  standardsToJson,
  updateDataStandard,
} from '@/services/admin';
import type { DataStandard, DataStandardDomain } from '@/services/admin';
import DataStandardFormModal from './DataStandardFormModal';
import DataStandardImportModal from './DataStandardImportModal';

const DOMAIN_ICONS: Record<DataStandardDomain, React.ReactNode> = {
  room: <Building2 size={15} />,
  resource: <Server size={15} />,
  power: <BatteryCharging size={15} />,
  network: <Network size={15} />,
};

const DOMAIN_COLORS: Record<DataStandardDomain, string> = {
  room: 'blue',
  resource: 'geekblue',
  power: 'orange',
  network: 'green',
};

const TYPE_COLORS: Record<string, string> = {
  string: 'default',
  number: 'blue',
  enum: 'purple',
  boolean: 'cyan',
  date: 'gold',
};

const typeLabel = (value: string) =>
  DATA_STANDARD_TYPES.find((item) => item.value === value)?.label ?? value;

const stamp = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');

const DataStandardList: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const [items, setItems] = useState<DataStandard[]>([]);
  const [domain, setDomain] = useState<DataStandardDomain>('room');
  const [keyword, setKeyword] = useState('');
  const [category, setCategory] = useState<string | undefined>();
  const [status, setStatus] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);
  const [editing, setEditing] = useState<DataStandard | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const reload = useCallback(() => setItems(getDataStandards()), []);

  useEffect(() => {
    reload();
  }, [reload]);

  const domainItems = useMemo(
    () =>
      items
        .filter((item) => item.domain === domain)
        .sort((a, b) => a.category.localeCompare(b.category) || a.code.localeCompare(b.code)),
    [items, domain],
  );

  const dataSource = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    return domainItems.filter((item) => {
      if (category && item.category !== category) return false;
      if (status === 'enabled' && !item.enabled) return false;
      if (status === 'disabled' && item.enabled) return false;
      if (!text) return true;
      return [item.code, item.name, item.description, item.valueRange]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(text));
    });
  }, [domainItems, keyword, category, status]);

  const enabledCount = domainItems.filter((item) => item.enabled).length;
  const requiredCount = domainItems.filter((item) => item.required).length;

  const switchDomain = (value: string) => {
    setDomain(value as DataStandardDomain);
    setCategory(undefined);
    setSelectedKeys([]);
  };

  const handleCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };

  const handleExport = (list: DataStandard[], scope: string, format: 'csv' | 'json') => {
    if (!list.length) {
      message.warning('当前没有可导出的标准数据');
      return;
    }
    if (format === 'csv') {
      downloadTextFile(
        `数据标准_${scope}_${stamp()}.csv`,
        standardsToCsv(list),
        'text/csv;charset=utf-8',
      );
    } else {
      downloadTextFile(
        `数据标准_${scope}_${stamp()}.json`,
        standardsToJson(list),
        'application/json;charset=utf-8',
      );
    }
    message.success(`已导出 ${list.length} 条标准`);
  };

  const exportMenu: MenuProps['items'] = [
    {
      key: 'csv-current',
      label: '导出当前筛选结果（CSV）',
      onClick: () => handleExport(dataSource, `${getDataStandardDomainLabel(domain)}_筛选`, 'csv'),
    },
    {
      key: 'csv-domain',
      label: '导出当前数据域（CSV）',
      onClick: () => handleExport(domainItems, getDataStandardDomainLabel(domain), 'csv'),
    },
    {
      key: 'json-all',
      label: '导出全部标准（JSON）',
      onClick: () => handleExport(items, '全部', 'json'),
    },
    { type: 'divider' },
    {
      key: 'template',
      label: '下载导入模板（CSV）',
      onClick: () =>
        downloadTextFile('数据标准导入模板.csv', buildStandardTemplate(), 'text/csv;charset=utf-8'),
    },
  ];

  const batchEnable = (enabled: boolean) => {
    selectedKeys.forEach((key) => {
      setDataStandardEnabled(String(key), enabled);
    });
    message.success(`已${enabled ? '启用' : '停用'} ${selectedKeys.length} 条标准`);
    setSelectedKeys([]);
    reload();
  };

  const columns: TableColumnsType<DataStandard> = [
    {
      title: '标准编码',
      dataIndex: 'code',
      width: 190,
      render: (value: string) => <Tag color="blue">{value}</Tag>,
    },
    {
      title: '标准名称',
      dataIndex: 'name',
      width: 150,
      render: (value: string, record) => (
        <span title={record.description}>{value}</span>
      ),
    },
    {
      title: '分类',
      dataIndex: 'category',
      width: 120,
      render: (value: string) => <Tag>{value}</Tag>,
    },
    {
      title: '数据类型',
      dataIndex: 'dataType',
      width: 90,
      render: (value: string) => <Tag color={TYPE_COLORS[value]}>{typeLabel(value)}</Tag>,
    },
    {
      title: '单位',
      dataIndex: 'unit',
      width: 80,
      render: (value?: string) => value || '—',
    },
    {
      title: '取值范围 / 枚举',
      dataIndex: 'valueRange',
      width: 180,
      ellipsis: true,
      render: (value?: string) => value || '—',
    },
    {
      title: '必填',
      dataIndex: 'required',
      width: 70,
      render: (value: boolean) =>
        value ? <Tag color="red">必填</Tag> : <Tag>选填</Tag>,
    },
    {
      title: '版本',
      dataIndex: 'version',
      width: 80,
    },
    {
      title: '状态',
      dataIndex: 'enabled',
      width: 80,
      render: (value: boolean, record) => (
        <Switch
          size="small"
          checked={value}
          disabled={!canWrite}
          onChange={(checked) => {
            updateDataStandard(record.id, { enabled: checked });
            reload();
          }}
        />
      ),
    },
    {
      title: '更新时间',
      dataIndex: 'updatedAt',
      width: 150,
      render: (value: string) => (value ? value.replace('T', ' ').slice(0, 16) : '—'),
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      fixed: 'right',
      render: (_: unknown, record) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            icon={<Edit3 size={14} />}
            disabled={!canWrite}
            onClick={() => {
              setEditing(record);
              setFormOpen(true);
            }}
          >
            编辑
          </Button>
          <Popconfirm
            title="确认删除该数据标准？"
            description="删除后关联的校验规则将失效"
            disabled={!canWrite}
            onConfirm={() => {
              deleteDataStandard(record.id);
              message.success('已删除');
              reload();
            }}
          >
            <Button
              type="link"
              size="small"
              danger
              disabled={!canWrite}
              icon={<Trash2 size={14} />}
            >
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const tabItems = DATA_STANDARD_DOMAINS.map((item) => {
    const count = items.filter((standard) => standard.domain === item.value).length;
    return {
      key: item.value,
      label: (
        <Space size={6}>
          {DOMAIN_ICONS[item.value]}
          <span>{item.label}</span>
          <Tag color={DOMAIN_COLORS[item.value]} style={{ marginInlineEnd: 0 }}>
            {count}
          </Tag>
        </Space>
      ),
    };
  });

  return (
    <PageContainer subTitle="统一管理机房、资源、电源、网络的数据标准，支持增删改查与批量导入导出">
      <Card>
        <Tabs activeKey={domain} items={tabItems} onChange={switchDomain} />

        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message={`${getDataStandardDomainLabel(domain)}标准共 ${domainItems.length} 项，启用 ${enabledCount} 项，必填 ${requiredCount} 项`}
          description={
            DATA_STANDARD_DOMAINS.find((item) => item.value === domain)?.description
          }
        />

        <Space wrap style={{ marginBottom: 16, width: '100%', justifyContent: 'space-between' }}>
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="搜索编码 / 名称 / 说明"
              style={{ width: 240 }}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
            <Select
              allowClear
              placeholder="全部分类"
              style={{ width: 140 }}
              value={category}
              options={(DATA_STANDARD_CATEGORIES[domain] ?? []).map((value) => ({
                value,
                label: value,
              }))}
              onChange={setCategory}
            />
            <Select
              style={{ width: 120 }}
              value={status}
              options={[
                { value: 'all', label: '全部状态' },
                { value: 'enabled', label: '已启用' },
                { value: 'disabled', label: '已停用' },
              ]}
              onChange={setStatus}
            />
            <Button
              icon={<RotateCcw size={14} />}
              onClick={() => {
                setKeyword('');
                setCategory(undefined);
                setStatus('all');
              }}
            >
              重置
            </Button>
          </Space>
          <Space wrap>
            <Dropdown menu={{ items: exportMenu }} placement="bottomRight">
              <Button icon={<Download size={14} />}>导出 / 模板</Button>
            </Dropdown>
            <Button
              icon={<Upload size={14} />}
              disabled={!canWrite}
              onClick={() => setImportOpen(true)}
            >
              导入
            </Button>
            <Button
              type="primary"
              icon={<Plus size={14} />}
              disabled={!canWrite}
              onClick={handleCreate}
            >
              新建标准
            </Button>
          </Space>
        </Space>

        {canWrite && selectedKeys.length > 0 && (
          <Alert
            style={{ marginBottom: 12 }}
            type="warning"
            showIcon
            message={`已选择 ${selectedKeys.length} 条标准`}
            action={
              <Space>
                <Button size="small" onClick={() => batchEnable(true)}>
                  批量启用
                </Button>
                <Button size="small" onClick={() => batchEnable(false)}>
                  批量停用
                </Button>
                <Popconfirm
                  title={`确认删除选中的 ${selectedKeys.length} 条标准？`}
                  onConfirm={() => {
                    deleteDataStandards(selectedKeys.map(String));
                    message.success('已批量删除');
                    setSelectedKeys([]);
                    reload();
                  }}
                >
                  <Button size="small" danger>
                    批量删除
                  </Button>
                </Popconfirm>
                <Button size="small" type="text" onClick={() => setSelectedKeys([])}>
                  取消选择
                </Button>
              </Space>
            }
          />
        )}

        <Table<DataStandard>
          rowKey="id"
          dataSource={dataSource}
          columns={columns}
          scroll={{ x: 1380 }}
          rowSelection={{
            selectedRowKeys: selectedKeys,
            onChange: setSelectedKeys,
            getCheckboxProps: () => ({ disabled: !canWrite }),
          }}
          pagination={{
            pageSize: 10,
            showSizeChanger: false,
            showTotal: (total) => `共 ${total} 条标准`,
          }}
        />
      </Card>

      <DataStandardFormModal
        open={formOpen}
        editing={editing}
        defaultDomain={domain}
        onCancel={() => {
          setFormOpen(false);
          setEditing(null);
        }}
        onSubmit={(values) => {
          if (isCodeTaken(values.domain, values.code, editing?.id)) {
            message.error(
              `编码 ${values.code} 在「${getDataStandardDomainLabel(values.domain)}」数据域中已存在`,
            );
            return;
          }
          if (editing) {
            updateDataStandard(editing.id, values);
            message.success('数据标准已更新');
          } else {
            createDataStandard(values);
            setDomain(values.domain);
            message.success('数据标准已创建');
          }
          setFormOpen(false);
          setEditing(null);
          reload();
        }}
      />

      <DataStandardImportModal
        open={importOpen}
        defaultDomain={domain}
        onCancel={() => setImportOpen(false)}
        onSuccess={(summary, importedDomain) => {
          setDomain(importedDomain ?? domain);
          setSelectedKeys([]);
          reload();
          message.success(
            `导入完成：新增 ${summary.created} 条，更新 ${summary.updated} 条，跳过 ${summary.skipped} 条`,
          );
        }}
      />
    </PageContainer>
  );
};

export default DataStandardList;
