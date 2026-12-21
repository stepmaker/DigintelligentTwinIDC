import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Button,
  Drawer,
  Form,
  Input,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tag,
} from 'antd';
import { Plus, Tags } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  batchTagMetadata,
  batchUnbindTag,
  createTag,
  deleteTag,
  getMetadataList,
  getTags,
  TAG_COLOR_OPTIONS,
  updateTag,
} from '@/services/governance/metadata';
import type {
  MetadataEntity,
  MetadataQuery,
  TagItem,
  TagQuery,
} from '@/services/governance/types';

interface TagFormValues {
  tagCode: string;
  tagName: string;
  tagGroup?: string;
  color?: string;
}

const TAG_GROUP_OPTIONS = [
  { label: '业务标签', value: 'business' },
  { label: '技术标签', value: 'technical' },
  { label: '治理标签', value: 'governance' },
];

const groupLabel = (value?: string | null) =>
  TAG_GROUP_OPTIONS.find((item) => item.value === value)?.label ?? value ?? '-';

const colorLabel = (value?: string | null) =>
  TAG_COLOR_OPTIONS.find((item) => item.value === value)?.label ?? value ?? '默认';

const MetadataTags: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const assocRef = useRef<ActionType | undefined>(undefined);
  const [form] = Form.useForm<TagFormValues>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<TagItem | null>(null);

  const [metadataOptions, setMetadataOptions] = useState<MetadataEntity[]>([]);
  const [tagOptions, setTagOptions] = useState<TagItem[]>([]);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchForm] = Form.useForm<{ tagId: number; metadataIds: number[] }>();
  const [batching, setBatching] = useState(false);

  const [assocTag, setAssocTag] = useState<TagItem | null>(null);
  const [selectedMetadataIds, setSelectedMetadataIds] = useState<number[]>([]);
  const [unbinding, setUnbinding] = useState(false);

  useEffect(() => {
    getMetadataList({ page: 1, pageSize: 200 })
      .then((result) => setMetadataOptions(result.list))
      .catch((error) => message.error((error as Error).message));
    getTags({ page: 1, pageSize: 200 })
      .then((result) => setTagOptions(result.list))
      .catch((error) => message.error((error as Error).message));
  }, []);

  const metadataSelectOptions = metadataOptions.map((item) => ({
    label: `${item.entityName} (${item.entityCode})`,
    value: item.id,
  }));

  const tagSelectOptions = tagOptions.map((item) => ({
    label: item.tagName,
    value: item.id,
  }));

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ color: 'blue', tagGroup: 'governance' });
    setOpen(true);
  };

  const openEdit = (record: TagItem) => {
    setEditing(record);
    form.setFieldsValue({
      tagCode: record.tagCode,
      tagName: record.tagName,
      tagGroup: record.tagGroup || undefined,
      color: record.color || undefined,
    });
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    if (editing) {
      await updateTag(editing.id, values);
      message.success('标签已更新');
    } else {
      await createTag(values);
      message.success('标签已创建');
    }
    setOpen(false);
    actionRef.current?.reload();
  };

  const submitBatch = async () => {
    const values = await batchForm.validateFields();
    setBatching(true);
    try {
      const result = await batchTagMetadata(values.tagId, values.metadataIds);
      message.success(`已为 ${result.bound} 条元数据绑定「${result.tag.tagName}」`);
      setBatchOpen(false);
      batchForm.resetFields();
      actionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setBatching(false);
    }
  };

  const openAssociations = (record: TagItem) => {
    setAssocTag(record);
    setSelectedMetadataIds([]);
  };

  const closeAssociations = () => {
    setAssocTag(null);
    setSelectedMetadataIds([]);
  };

  const submitBatchUnbind = async () => {
    if (!assocTag || selectedMetadataIds.length === 0) return;
    setUnbinding(true);
    try {
      const result = await batchUnbindTag(assocTag.id, selectedMetadataIds);
      message.success(`已解除 ${result.unbound} 条关联`);
      setSelectedMetadataIds([]);
      assocRef.current?.reload();
      actionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setUnbinding(false);
    }
  };

  const columns: ProColumns<TagItem>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '标签编码 / 名称' },
    },
    { title: '标签编码', dataIndex: 'tagCode', copyable: true, width: 180 },
    { title: '标签名称', dataIndex: 'tagName', width: 180 },
    {
      title: '分组',
      dataIndex: 'tagGroup',
      width: 120,
      valueEnum: {
        business: { text: '业务标签' },
        technical: { text: '技术标签' },
        governance: { text: '治理标签' },
      },
      render: (_, record) => groupLabel(record.tagGroup),
    },
    {
      title: '颜色',
      dataIndex: 'color',
      width: 120,
      hideInSearch: true,
      render: (_, record) => (
        <Tag color={record.color || undefined}>{colorLabel(record.color)}</Tag>
      ),
    },
    {
      title: '引用数',
      dataIndex: 'usageCount',
      width: 90,
      hideInSearch: true,
      render: (_, record) => record.usageCount ?? 0,
    },
    {
      title: '创建时间',
      dataIndex: 'createTime',
      width: 170,
      hideInSearch: true,
    },
    {
      title: '操作',
      valueType: 'option',
      width: 210,
      render: (_, record) => [
        <Button
          key="assoc"
          type="link"
          size="small"
          onClick={() => openAssociations(record)}
        >
          关联元数据
        </Button>,
        canWrite ? (
          <Button key="edit" type="link" size="small" onClick={() => openEdit(record)}>
            编辑
          </Button>
        ) : null,
        canWrite ? (
          <Popconfirm
            key="delete"
            title="确认删除该标签？删除后关联关系一并移除"
            onConfirm={async () => {
              await deleteTag(record.id);
              message.success('标签已删除');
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

  return (
    <PageContainer subTitle="维护业务/技术/治理标签，并批量绑定到元数据实体">
      <ProTable<TagItem, TagQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="标签库"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getTags({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              tagGroup: params.tagGroup,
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
                  key="batch"
                  icon={<Tags size={16} />}
                  onClick={() => {
                    batchForm.resetFields();
                    setBatchOpen(true);
                  }}
                >
                  批量打标
                </Button>,
                <Button
                  key="add"
                  type="primary"
                  icon={<Plus size={16} />}
                  onClick={openCreate}
                >
                  新建标签
                </Button>,
              ]
            : []
        }
      />

      <Modal
        title={editing ? '编辑标签' : '新建标签'}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={submit}
        width={520}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="tagCode"
            label="标签编码"
            rules={[
              { required: true, message: '请输入标签编码' },
              {
                pattern: /^[a-z][a-z0-9_]{1,63}$/,
                message: '小写字母开头，仅含小写字母、数字、下划线',
              },
            ]}
          >
            <Input disabled={Boolean(editing)} placeholder="core_business" />
          </Form.Item>
          <Form.Item
            name="tagName"
            label="标签名称"
            rules={[{ required: true, message: '请输入标签名称' }]}
          >
            <Input placeholder="核心业务" />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="tagGroup" label="分组" style={{ flex: 1 }}>
              <Select allowClear options={TAG_GROUP_OPTIONS} />
            </Form.Item>
            <Form.Item name="color" label="颜色" style={{ flex: 1 }}>
              <Select allowClear options={TAG_COLOR_OPTIONS} />
            </Form.Item>
          </Space>
        </Form>
      </Modal>

      <Modal
        title="批量打标"
        open={batchOpen}
        onCancel={() => setBatchOpen(false)}
        onOk={submitBatch}
        confirmLoading={batching}
        width={620}
        destroyOnHidden
      >
        <Form form={batchForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="tagId"
            label="选择标签"
            rules={[{ required: true, message: '请选择标签' }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="请选择标签"
              options={tagSelectOptions}
            />
          </Form.Item>
          <Form.Item
            name="metadataIds"
            label="选择元数据"
            rules={[{ required: true, message: '请选择元数据' }]}
          >
            <Select
              mode="multiple"
              showSearch
              optionFilterProp="label"
              placeholder="可搜索实体名称或编码"
              options={metadataSelectOptions}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={`关联元数据 · ${assocTag?.tagName ?? ''}`}
        open={Boolean(assocTag)}
        onClose={closeAssociations}
        width={860}
        destroyOnHidden
        extra={
          canWrite ? (
            <Popconfirm
              title={`确认解除选中的 ${selectedMetadataIds.length} 条关联？`}
              onConfirm={submitBatchUnbind}
              disabled={selectedMetadataIds.length === 0}
            >
              <Button
                danger
                disabled={selectedMetadataIds.length === 0}
                loading={unbinding}
              >
                批量解绑
              </Button>
            </Popconfirm>
          ) : null
        }
      >
        <ProTable<MetadataEntity, MetadataQuery>
          rowKey="id"
          actionRef={assocRef}
          search={false}
          options={false}
          pagination={{ pageSize: 10, showSizeChanger: true }}
          rowSelection={{
            selectedRowKeys: selectedMetadataIds,
            onChange: (keys) => setSelectedMetadataIds(keys.map(Number)),
          }}
          request={async (params) => {
            if (!assocTag) return { data: [], total: 0, success: true };
            try {
              const result = await getMetadataList({
                page: params.current,
                pageSize: params.pageSize,
                tagId: assocTag.id,
              });
              return { data: result.list, total: result.total, success: true };
            } catch (error) {
              message.error((error as Error).message);
              return { data: [], total: 0, success: false };
            }
          }}
          columns={[
            { title: '实体名称', dataIndex: 'entityName', width: 180 },
            { title: '实体编码', dataIndex: 'entityCode', width: 180 },
            {
              title: '数据源',
              dataIndex: 'sourceName',
              width: 160,
              render: (_, record) => record.sourceName || '-',
            },
            {
              title: 'iTop 类',
              dataIndex: 'itopClass',
              width: 130,
              render: (_, record) => record.itopClass || '-',
            },
            {
              title: '最近同步',
              dataIndex: 'lastSyncTime',
              width: 170,
              render: (_, record) => record.lastSyncTime || '-',
            },
          ]}
        />
      </Drawer>
    </PageContainer>
  );
};

export default MetadataTags;
