import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { PageContainer, ProTable } from '@ant-design/pro-components';
import {
  Button,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  message,
  Popconfirm,
  Select,
  Tag,
} from 'antd';
import { Download, Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createDict,
  createDictItem,
  DOMAIN_OPTIONS,
  deleteDict,
  deleteDictItem,
  getDictItems,
  getDicts,
  resolveDict,
  updateDict,
  updateDictItem,
} from '@/services/governance/standard';
import type {
  DataDict,
  DictItem,
  DictQuery,
} from '@/services/governance/types';

const DOMAIN_ENUM = Object.fromEntries(
  DOMAIN_OPTIONS.map((item) => [item.value, { text: item.label }]),
);

const STATUS_ENUM = {
  '1': { text: '启用' },
  '0': { text: '停用' },
};

const domainLabel = (value: string) =>
  DOMAIN_OPTIONS.find((item) => item.value === value)?.label ?? value;

const StandardDict: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const itemActionRef = useRef<ActionType | undefined>(undefined);
  const [dictForm] = Form.useForm<DataDict>();
  const [itemForm] = Form.useForm<DictItem>();

  const [dictOpen, setDictOpen] = useState(false);
  const [editing, setEditing] = useState<DataDict | null>(null);
  const [activeDict, setActiveDict] = useState<DataDict | null>(null);
  const [itemOpen, setItemOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<DictItem | null>(null);
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    if (!activeDict) return;
    setExporting(true);
    try {
      const data = await resolveDict(
        activeDict.domainCode,
        activeDict.dictCode,
      );
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${activeDict.domainCode}.${activeDict.dictCode}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      message.success('字典已导出');
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setExporting(false);
    }
  };

  const openCreate = () => {
    setEditing(null);
    dictForm.resetFields();
    dictForm.setFieldsValue({ status: 1 });
    setDictOpen(true);
  };

  const openEdit = (record: DataDict) => {
    setEditing(record);
    dictForm.setFieldsValue(record);
    setDictOpen(true);
  };

  const submitDict = async () => {
    const values = await dictForm.validateFields();
    if (editing) {
      await updateDict(editing.id, values);
      message.success('字典已更新');
    } else {
      await createDict(values);
      message.success('字典已创建');
    }
    setDictOpen(false);
    actionRef.current?.reload();
  };

  const openItemCreate = () => {
    setEditingItem(null);
    itemForm.resetFields();
    itemForm.setFieldsValue({ status: 1, sortNo: 0 });
    setItemOpen(true);
  };

  const openItemEdit = (record: DictItem) => {
    setEditingItem(record);
    itemForm.setFieldsValue(record);
    setItemOpen(true);
  };

  const submitItem = async () => {
    if (!activeDict) return;
    const values = await itemForm.validateFields();
    if (editingItem) {
      await updateDictItem(editingItem.id, values);
      message.success('字典项已更新');
    } else {
      await createDictItem(activeDict.id, values);
      message.success('字典项已创建');
    }
    setItemOpen(false);
    itemActionRef.current?.reload();
  };

  const columns: ProColumns<DataDict>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '字典编码 / 名称' },
    },
    {
      title: '业务域',
      dataIndex: 'domainCode',
      valueEnum: DOMAIN_ENUM,
      width: 100,
      render: (_, record) => (
        <Tag color="blue">{domainLabel(record.domainCode)}</Tag>
      ),
    },
    { title: '字典编码', dataIndex: 'dictCode', copyable: true, width: 160 },
    {
      title: '引用标识',
      dataIndex: 'refKey',
      width: 220,
      hideInSearch: true,
      render: (_, record) => (
        <Tag color="geekblue">{`${record.domainCode}.${record.dictCode}`}</Tag>
      ),
    },
    { title: '字典名称', dataIndex: 'dictName', width: 180 },
    {
      title: '状态',
      dataIndex: 'status',
      valueEnum: STATUS_ENUM,
      width: 90,
      render: (_, record) =>
        record.status === 1 ? (
          <Tag color="green">启用</Tag>
        ) : (
          <Tag color="default">停用</Tag>
        ),
    },
    { title: '备注', dataIndex: 'remark', ellipsis: true, hideInSearch: true },
    {
      title: '更新时间',
      dataIndex: 'updateTime',
      valueType: 'dateTime',
      width: 170,
      hideInSearch: true,
    },
    {
      title: '操作',
      valueType: 'option',
      width: 220,
      render: (_, record) => [
        <Button
          key="items"
          type="link"
          size="small"
          onClick={() => setActiveDict(record)}
        >
          字典项
        </Button>,
        canWrite ? (
          <Button
            key="edit"
            type="link"
            size="small"
            onClick={() => openEdit(record)}
          >
            编辑
          </Button>
        ) : null,
        canWrite ? (
          <Popconfirm
            key="delete"
            title="删除后不可恢复，确认删除？"
            onConfirm={async () => {
              await deleteDict(record.id);
              message.success('字典已删除');
              actionRef.current?.reload();
            }}
          >
            <Button type="link" size="small" danger>
              删除
            </Button>
          </Popconfirm>
        ) : null,
      ],
    },
  ];

  const itemColumns: ProColumns<DictItem>[] = [
    { title: '值', dataIndex: 'itemValue', width: 160 },
    { title: '标签', dataIndex: 'itemLabel', width: 160 },
    { title: '排序', dataIndex: 'sortNo', width: 80, hideInSearch: true },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      hideInSearch: true,
      render: (_, record) =>
        record.status === 1 ? (
          <Tag color="green">启用</Tag>
        ) : (
          <Tag color="default">停用</Tag>
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 140,
      render: (_, record) =>
        canWrite
          ? [
              <Button
                key="edit"
                type="link"
                size="small"
                onClick={() => openItemEdit(record)}
              >
                编辑
              </Button>,
              <Popconfirm
                key="delete"
                title="确认删除该字典项？"
                onConfirm={async () => {
                  await deleteDictItem(record.id);
                  message.success('字典项已删除');
                  itemActionRef.current?.reload();
                }}
              >
                <Button type="link" size="small" danger>
                  删除
                </Button>
              </Popconfirm>,
            ]
          : [],
    },
  ];

  return (
    <PageContainer subTitle="统一维护业务枚举、状态值与字段含义">
      <ProTable<DataDict, DictQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="数据字典"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getDicts({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              domainCode: params.domainCode,
              status: params.status,
            });
            return { data: result.list, total: result.total, success: true };
          } catch (error) {
            message.error((error as Error).message);
            return { data: [], total: 0, success: false };
          }
        }}
        toolBarRender={() =>
          canWrite
            ? [
                <Button
                  key="add"
                  type="primary"
                  icon={<Plus size={16} />}
                  onClick={openCreate}
                >
                  新建字典
                </Button>,
              ]
            : []
        }
      />

      <Modal
        title={editing ? '编辑字典' : '新建字典'}
        open={dictOpen}
        onCancel={() => setDictOpen(false)}
        onOk={submitDict}
        destroyOnHidden
      >
        <Form form={dictForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="domainCode"
            label="业务域"
            rules={[{ required: true, message: '请选择业务域' }]}
          >
            <Select options={DOMAIN_OPTIONS} disabled={Boolean(editing)} />
          </Form.Item>
          <Form.Item
            name="dictCode"
            label="字典编码"
            rules={[
              { required: true, message: '请输入字典编码' },
              {
                pattern: /^[a-z][a-z0-9_]{1,63}$/,
                message: '小写字母开头，仅含小写字母、数字、下划线',
              },
            ]}
          >
            <Input disabled={Boolean(editing)} placeholder="device_status" />
          </Form.Item>
          <Form.Item
            name="dictName"
            label="字典名称"
            rules={[{ required: true, message: '请输入字典名称' }]}
          >
            <Input placeholder="设备状态" />
          </Form.Item>
          <Form.Item name="status" label="状态" initialValue={1}>
            <Select
              options={[
                { label: '启用', value: 1 },
                { label: '停用', value: 0 },
              ]}
            />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={3} maxLength={512} showCount />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={`字典项 · ${activeDict?.dictName ?? ''}`}
        width={720}
        open={Boolean(activeDict)}
        onClose={() => setActiveDict(null)}
        destroyOnHidden
      >
        <ProTable<DictItem, { dictId?: number; keyword?: string }>
          rowKey="id"
          actionRef={itemActionRef}
          columns={itemColumns}
          params={{ dictId: activeDict?.id }}
          search={false}
          options={false}
          pagination={false}
          request={async () => {
            if (!activeDict) return { data: [], total: 0, success: true };
            try {
              const result = await getDictItems(activeDict.id);
              return { data: result.list, total: result.total, success: true };
            } catch (error) {
              message.error((error as Error).message);
              return { data: [], total: 0, success: false };
            }
          }}
          toolBarRender={() =>
            [
              <Button
                key="export"
                icon={<Download size={16} />}
                loading={exporting}
                onClick={handleExport}
              >
                导出 JSON
              </Button>,
              canWrite ? (
                <Button
                  key="add-item"
                  type="primary"
                  icon={<Plus size={16} />}
                  onClick={openItemCreate}
                >
                  新增字典项
                </Button>
              ) : null,
            ].filter(Boolean)
          }
        />
      </Drawer>

      <Modal
        title={editingItem ? '编辑字典项' : '新增字典项'}
        open={itemOpen}
        onCancel={() => setItemOpen(false)}
        onOk={submitItem}
        destroyOnHidden
      >
        <Form form={itemForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="itemValue"
            label="值"
            rules={[{ required: true, message: '请输入值' }]}
          >
            <Input placeholder="in_use" />
          </Form.Item>
          <Form.Item
            name="itemLabel"
            label="标签"
            rules={[{ required: true, message: '请输入标签' }]}
          >
            <Input placeholder="在用" />
          </Form.Item>
          <Form.Item name="sortNo" label="排序" initialValue={0}>
            <InputNumber min={0} max={9999} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="status" label="状态" initialValue={1}>
            <Select
              options={[
                { label: '启用', value: 1 },
                { label: '停用', value: 0 },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default StandardDict;
