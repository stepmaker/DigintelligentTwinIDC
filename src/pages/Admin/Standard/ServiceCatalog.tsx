import { PageContainer } from '@ant-design/pro-components';
import type { TreeProps } from 'antd';
import {
  Button,
  Card,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  message,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tree,
} from 'antd';
import { Edit3, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePermission } from '@/hooks/usePermission';
import type {
  ServiceCatalogItem,
  SlaPolicy,
  TicketTypeCode,
} from '@/services/admin';
import {
  createCatalog,
  deleteCatalog,
  getCatalogs,
  getSlaPolicies,
  PERMISSIONS,
  updateCatalog,
} from '@/services/admin';

const TYPE_LABEL: Record<TicketTypeCode, string> = {
  incident: '故障',
  change: '变更',
  service_request: '服务请求',
};

const TYPE_KEYS = Object.keys(TYPE_LABEL) as TicketTypeCode[];

type CatalogFilter = {
  id?: string;
  category?: string;
  ticketType?: TicketTypeCode;
};

const ServiceCatalog: React.FC = () => {
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.ADMIN_WRITE);
  const [items, setItems] = useState<ServiceCatalogItem[]>([]);
  const [policies, setPolicies] = useState<SlaPolicy[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<ServiceCatalogItem | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<React.Key[]>([]);
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>({});
  const [form] = Form.useForm();

  const reload = useCallback(() => {
    setItems(getCatalogs());
    setPolicies(getSlaPolicies());
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const { treeData, nodeFilters } = useMemo(() => {
    const data: NonNullable<TreeProps['treeData']> = [];
    const filters = new Map<string, CatalogFilter>();
    const categories = [...new Set(items.map((item) => item.category))];

    categories.forEach((category, categoryIndex) => {
      const categoryItems = items.filter((item) => item.category === category);
      const categoryKey = `category-${categoryIndex}`;
      const typeNodes: NonNullable<TreeProps['treeData']> = [];
      filters.set(categoryKey, { category });

      TYPE_KEYS.forEach((ticketType) => {
        const typeItems = categoryItems.filter(
          (item) => item.ticketType === ticketType,
        );
        if (typeItems.length === 0) return;

        const typeKey = `${categoryKey}-${ticketType}`;
        filters.set(typeKey, { category, ticketType });
        typeNodes.push({
          key: typeKey,
          title: `${TYPE_LABEL[ticketType]}（${typeItems.length}）`,
          children: [...typeItems]
            .sort((a, b) => a.sort - b.sort)
            .map((item) => {
              const key = `item-${item.id}`;
              const slaName =
                policies.find((policy) => policy.id === item.slaPolicyId)
                  ?.name || '未设置 SLA';
              filters.set(key, { id: item.id });
              return {
                key,
                title: `${slaName} · ${item.defaultTeam}${item.enabled ? '' : '（停用）'}`,
                isLeaf: true,
              };
            }),
        });
      });

      data.push({
        key: categoryKey,
        title: `${category}（${categoryItems.length}）`,
        children: typeNodes,
      });
    });

    return { treeData: data, nodeFilters: filters };
  }, [items, policies]);

  const visibleItems = useMemo(
    () =>
      items.filter((item) => {
        if (catalogFilter.id) return item.id === catalogFilter.id;
        if (
          catalogFilter.category &&
          item.category !== catalogFilter.category
        ) {
          return false;
        }
        if (
          catalogFilter.ticketType &&
          item.ticketType !== catalogFilter.ticketType
        ) {
          return false;
        }
        return true;
      }),
    [items, catalogFilter],
  );

  const openEditor = (record?: ServiceCatalogItem) => {
    setEditing(record ?? null);
    form.setFieldsValue(
      record ?? {
        category: '',
        ticketType: 'incident',
        defaultTeam: '',
        slaPolicyId: undefined,
        impact: 3,
        urgency: 3,
        description: '',
        enabled: true,
        sort: items.length + 1,
      },
    );
    setOpen(true);
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    if (editing) {
      updateCatalog(editing.id, values);
      message.success('服务目录已更新');
    } else {
      createCatalog(values);
      message.success('服务目录已创建');
    }
    setOpen(false);
    setEditing(null);
    reload();
  };

  const columns = [
    { title: '服务分类', dataIndex: 'category', width: 180 },
    {
      title: '工单类型',
      dataIndex: 'ticketType',
      width: 110,
      render: (value: TicketTypeCode) => (
        <Tag
          color={
            value === 'incident' ? 'red' : value === 'change' ? 'blue' : 'green'
          }
        >
          {TYPE_LABEL[value]}
        </Tag>
      ),
    },
    { title: '默认班组', dataIndex: 'defaultTeam', width: 140 },
    {
      title: 'SLA 策略',
      dataIndex: 'slaPolicyId',
      width: 120,
      render: (value?: string) =>
        policies.find((item) => item.id === value)?.name || '—',
    },
    {
      title: '默认优先级',
      key: 'priority',
      width: 110,
      render: (_: unknown, record: ServiceCatalogItem) =>
        record.impact && record.urgency
          ? `影响 ${record.impact} / 紧急 ${record.urgency}`
          : '—',
    },
    { title: '排序', dataIndex: 'sort', width: 70 },
    {
      title: '启用',
      dataIndex: 'enabled',
      width: 80,
      render: (value: boolean, record: ServiceCatalogItem) => (
        <Switch
          size="small"
          checked={value}
          disabled={!canWrite}
          onChange={(checked) => {
            updateCatalog(record.id, { enabled: checked });
            reload();
          }}
        />
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      render: (_: unknown, record: ServiceCatalogItem) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            icon={<Edit3 size={14} />}
            disabled={!canWrite}
            onClick={() => openEditor(record)}
          >
            编辑
          </Button>
          <Popconfirm
            title="确认删除该服务目录？"
            disabled={!canWrite}
            onConfirm={() => {
              deleteCatalog(record.id);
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

  return (
    <PageContainer
      extra={
        canWrite && (
          <Button
            type="primary"
            icon={<Plus size={14} />}
            onClick={() => openEditor()}
          >
            新建服务目录
          </Button>
        )
      }
    >
      <Row gutter={16}>
        <Col xs={24} lg={7} xl={6}>
          <Card title="服务目录树" size="small" style={{ marginBottom: 16 }}>
            {items.length > 0 && (
              <Tree
                showLine
                blockNode
                defaultExpandAll
                selectedKeys={selectedKeys}
                treeData={treeData}
                onSelect={(keys) => {
                  setSelectedKeys(keys);
                  setCatalogFilter(
                    keys.length > 0
                      ? nodeFilters.get(String(keys[0])) || {}
                      : {},
                  );
                }}
              />
            )}
          </Card>
        </Col>
        <Col xs={24} lg={17} xl={18}>
          <Card title={`服务配置（${visibleItems.length}）`} size="small">
            <Table<ServiceCatalogItem>
              rowKey="id"
              dataSource={visibleItems}
              columns={columns}
              pagination={false}
              scroll={{ x: 1100 }}
            />
          </Card>
        </Col>
      </Row>
      <Modal
        title={editing ? '编辑服务目录' : '新建服务目录'}
        open={open}
        onCancel={() => {
          setOpen(false);
          setEditing(null);
        }}
        onOk={handleSave}
        okText="保存"
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="category"
            label="服务分类"
            rules={[{ required: true, message: '请输入服务分类' }]}
          >
            <Input placeholder="如：配电 UPS 服务" />
          </Form.Item>
          <Form.Item
            name="ticketType"
            label="工单类型"
            rules={[{ required: true, message: '请选择工单类型' }]}
          >
            <Select
              options={[
                { value: 'incident', label: '故障工单' },
                { value: 'change', label: '变更工单' },
                { value: 'service_request', label: '服务请求' },
              ]}
            />
          </Form.Item>
          <Form.Item
            name="defaultTeam"
            label="默认负责班组"
            rules={[{ required: true, message: '请输入默认班组' }]}
          >
            <Input placeholder="如：网络运维组" />
          </Form.Item>
          <Form.Item name="slaPolicyId" label="默认 SLA 策略">
            <Select
              allowClear
              options={policies.map((item) => ({
                value: item.id,
                label: `${item.name}（响应 ${item.responseMinutes} 分钟 / 解决 ${item.resolveMinutes} 分钟）`,
              }))}
            />
          </Form.Item>
          <Space size={16} style={{ width: '100%' }}>
            <Form.Item name="impact" label="默认影响度">
              <Select
                style={{ width: 140 }}
                options={[1, 2, 3, 4].map((value) => ({
                  value,
                  label: `${value} 级`,
                }))}
              />
            </Form.Item>
            <Form.Item name="urgency" label="默认紧急度">
              <Select
                style={{ width: 140 }}
                options={[1, 2, 3, 4].map((value) => ({
                  value,
                  label: `${value} 级`,
                }))}
              />
            </Form.Item>
            <Form.Item name="sort" label="排序">
              <InputNumber min={1} max={999} />
            </Form.Item>
          </Space>
          <Form.Item name="description" label="说明">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default ServiceCatalog;
