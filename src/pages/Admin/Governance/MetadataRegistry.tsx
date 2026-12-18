import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  Button,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  message,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { MinusCircle, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  DATA_LEVEL_OPTIONS,
  bindMetadataTags,
  deleteMetadata,
  getMetadataDetail,
  getMetadataList,
  getSources,
  getTags,
  registerMetadata,
  unbindMetadataTag,
  updateMetadata,
} from '@/services/governance/metadata';
import type {
  DataLevel,
  MetadataColumn,
  MetadataDetail,
  MetadataEntity,
  MetadataQuery,
  MetadataSource,
  TagItem,
} from '@/services/governance/types';

interface RegisterColumnFormValues {
  colCode: string;
  colName: string;
  dataType?: string;
  dataLevel?: DataLevel;
  length?: number;
}

interface RegisterFormValues {
  sourceId: number;
  entityCode: string;
  entityName: string;
  itopClass?: string;
  owner?: string;
  dataLevel?: DataLevel;
  columns?: RegisterColumnFormValues[];
}

interface EditFormValues {
  entityName: string;
  owner?: string;
  dataLevel?: DataLevel;
  qualityScore?: number;
}

const ITop_CLASS_OPTIONS = [
  { label: 'Rack（机柜）', value: 'Rack' },
  { label: 'Server（服务器）', value: 'Server' },
  { label: 'NetworkDevice（网络设备）', value: 'NetworkDevice' },
];

const ITop_CLASS_ENUM = {
  Rack: { text: 'Rack' },
  Server: { text: 'Server' },
  NetworkDevice: { text: 'NetworkDevice' },
};

const DATA_TYPE_OPTIONS = [
  { label: '字符串', value: 'string' },
  { label: '数值', value: 'number' },
  { label: '布尔', value: 'boolean' },
  { label: '时间', value: 'datetime' },
];

const DATA_LEVEL_ENUM: Record<string, { text: string }> = {
  L1: { text: 'L1 公开' },
  L2: { text: 'L2 内部' },
  L3: { text: 'L3 敏感' },
  L4: { text: 'L4 核心' },
};

const DATA_LEVEL_COLOR: Record<string, string | undefined> = {
  L1: 'green',
  L2: 'blue',
  L3: 'orange',
  L4: 'red',
};

const renderDataLevel = (level?: DataLevel) => {
  if (!level) return '-';
  return <Tag color={DATA_LEVEL_COLOR[level]}>{DATA_LEVEL_ENUM[level]?.text ?? level}</Tag>;
};

const MetadataRegistry: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const [registerForm] = Form.useForm<RegisterFormValues>();
  const [editForm] = Form.useForm<EditFormValues>();

  const [sources, setSources] = useState<MetadataSource[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [editing, setEditing] = useState<MetadataEntity | null>(null);
  const [detail, setDetail] = useState<MetadataDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([]);
  const [savingTags, setSavingTags] = useState(false);

  const loadOptions = async () => {
    try {
      const [sourceResult, tagResult] = await Promise.all([
        getSources({ page: 1, pageSize: 200 }),
        getTags({ page: 1, pageSize: 200 }),
      ]);
      setSources(sourceResult.list);
      setTags(tagResult.list);
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  useEffect(() => {
    loadOptions();
  }, []);

  const sourceOptions = sources.map((item) => ({
    label: item.sourceName,
    value: item.id,
  }));
  const tagOptions = tags.map((item) => ({
    label: item.tagName,
    value: item.id,
  }));

  const openDetail = async (id: number) => {
    setDetailLoading(true);
    try {
      const result = await getMetadataDetail(id);
      setDetail(result);
      setSelectedTagIds(result.tags.map((item) => item.id));
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async () => {
    if (!detail) return;
    try {
      const result = await getMetadataDetail(detail.id);
      setDetail(result);
      setSelectedTagIds(result.tags.map((item) => item.id));
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const submitRegister = async () => {
    const values = await registerForm.validateFields();
    await registerMetadata(values);
    message.success('元数据已注册');
    setRegisterOpen(false);
    actionRef.current?.reload();
  };

  const submitEdit = async () => {
    if (!editing) return;
    const values = await editForm.validateFields();
    await updateMetadata(editing.id, values);
    message.success('元数据已更新');
    setEditing(null);
    actionRef.current?.reload();
    await refreshDetail();
  };

  const saveTags = async () => {
    if (!detail) return;
    const current = new Set(detail.tags.map((item) => item.id));
    const target = new Set(selectedTagIds);
    const added = [...target].filter((id) => !current.has(id));
    const removed = [...current].filter((id) => !target.has(id));
    if (added.length === 0 && removed.length === 0) {
      message.info('标签未变化');
      return;
    }
    setSavingTags(true);
    try {
      if (added.length > 0) await bindMetadataTags(detail.id, added);
      for (const tagId of removed) {
        await unbindMetadataTag(detail.id, tagId);
      }
      message.success('标签已更新');
      await refreshDetail();
      actionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSavingTags(false);
    }
  };

  const columns: ProColumns<MetadataEntity>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: '实体编码 / 名称' },
    },
    {
      title: '数据源',
      dataIndex: 'sourceId',
      width: 150,
      valueType: 'select',
      fieldProps: { options: sourceOptions },
      render: (_, record) => record.sourceName || '-',
    },
    {
      title: '标签',
      dataIndex: 'tagId',
      width: 150,
      valueType: 'select',
      fieldProps: { options: tagOptions },
      hideInTable: true,
    },
    { title: '实体名称', dataIndex: 'entityName', width: 160 },
    { title: '实体编码', dataIndex: 'entityCode', copyable: true, width: 160 },
    {
      title: 'iTop 类',
      dataIndex: 'itopClass',
      width: 150,
      valueType: 'select',
      valueEnum: ITop_CLASS_ENUM,
      fieldProps: { allowClear: true, placeholder: '全部' },
      render: (_, record) => record.itopClass || '-',
    },
    {
      title: '分级',
      dataIndex: 'dataLevel',
      width: 120,
      valueType: 'select',
      valueEnum: DATA_LEVEL_ENUM,
      fieldProps: { allowClear: true, placeholder: '全部' },
      render: (_, record) => renderDataLevel(record.dataLevel),
    },
    {
      title: '负责人',
      dataIndex: 'owner',
      width: 120,
      hideInSearch: true,
      render: (_, record) => record.owner || '-',
    },
    {
      title: '质量分',
      dataIndex: 'qualityScore',
      width: 90,
      hideInSearch: true,
      render: (_, record) =>
        record.qualityScore === null || record.qualityScore === undefined
          ? '-'
          : record.qualityScore,
    },
    {
      title: '字段数',
      dataIndex: 'columnCount',
      width: 80,
      hideInSearch: true,
      render: (_, record) => record.columnCount ?? '-',
    },
    {
      title: '标签',
      dataIndex: 'tags',
      width: 220,
      hideInSearch: true,
      render: (_, record) => (
        <Space size={4} wrap>
          {(record.tags || []).map((tag) => (
            <Tag key={tag.id} color={tag.color || undefined}>
              {tag.tagName}
            </Tag>
          ))}
          {(record.tags || []).length === 0 ? '-' : null}
        </Space>
      ),
    },
    {
      title: '最近同步',
      dataIndex: 'lastSyncTime',
      width: 170,
      hideInSearch: true,
      render: (_, record) => record.lastSyncTime || '-',
    },
    {
      title: '操作',
      valueType: 'option',
      width: 180,
      render: (_, record) => [
        <Button key="detail" type="link" size="small" onClick={() => openDetail(record.id)}>
          详情
        </Button>,
        canWrite ? (
          <Button
            key="edit"
            type="link"
            size="small"
            onClick={() => {
              setEditing(record);
              editForm.setFieldsValue({
                entityName: record.entityName,
                owner: record.owner || undefined,
                dataLevel: record.dataLevel,
                qualityScore: record.qualityScore ?? undefined,
              });
            }}
          >
            编辑
          </Button>
        ) : null,
        canWrite ? (
          <Popconfirm
            key="delete"
            title="确认删除该元数据？"
            onConfirm={async () => {
              await deleteMetadata(record.id);
              message.success('元数据已删除');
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

  const columnColumns: TableColumnsType<MetadataColumn> = [
    { title: '字段编码', dataIndex: 'colCode', width: 180 },
    { title: '字段名称', dataIndex: 'colName', width: 160 },
    { title: '类型', dataIndex: 'dataType', width: 100 },
    {
      title: '分级',
      dataIndex: 'dataLevel',
      width: 100,
      render: (_, record) => renderDataLevel(record.dataLevel),
    },
    { title: '长度', dataIndex: 'length', width: 80 },
    {
      title: '可空',
      dataIndex: 'nullable',
      width: 70,
      render: (_, record) => (record.nullable ? '是' : '否'),
    },
    {
      title: '主键',
      dataIndex: 'isPk',
      width: 70,
      render: (_, record) => (record.isPk ? '是' : '否'),
    },
    {
      title: '唯一',
      dataIndex: 'isUnique',
      width: 70,
      render: (_, record) => (record.isUnique ? '是' : '否'),
    },
  ];

  return (
    <PageContainer subTitle="浏览已采集的元数据实体与字段，维护业务归属与标签">
      <ProTable<MetadataEntity, MetadataQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="元数据目录"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getMetadataList({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              sourceId: params.sourceId,
              entityCode: params.entityCode,
              itopClass: params.itopClass,
              tagId: params.tagId,
              dataLevel: params.dataLevel,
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
                  onClick={() => {
                    registerForm.resetFields();
                    setRegisterOpen(true);
                  }}
                >
                  手动注册
                </Button>,
              ]
            : []
        }
      />

      <Modal
        title="手动注册元数据"
        open={registerOpen}
        onCancel={() => setRegisterOpen(false)}
        onOk={submitRegister}
        width={760}
        destroyOnHidden
      >
        <Form
          form={registerForm}
          layout="vertical"
          style={{ marginTop: 16 }}
          initialValues={{ columns: [], dataLevel: 'L2' }}
        >
          <Form.Item
            name="sourceId"
            label="数据源"
            rules={[{ required: true, message: '请选择数据源' }]}
          >
            <Select options={sourceOptions} showSearch optionFilterProp="label" />
          </Form.Item>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item
              name="entityCode"
              label="实体编码"
              style={{ flex: 1 }}
              rules={[
                { required: true, message: '请输入实体编码' },
                {
                  pattern: /^[a-z][a-z0-9_]{1,63}$/,
                  message: '小写字母开头，仅含小写字母、数字、下划线',
                },
              ]}
            >
              <Input placeholder="custom_entity" />
            </Form.Item>
            <Form.Item
              name="entityName"
              label="实体名称"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请输入实体名称' }]}
            >
              <Input placeholder="自定义实体" />
            </Form.Item>
          </Space>
          <Space size={12} style={{ display: 'flex' }}>
            <Form.Item name="itopClass" label="iTop 类" style={{ flex: 1 }}>
              <Select allowClear options={ITop_CLASS_OPTIONS} />
            </Form.Item>
            <Form.Item
              name="dataLevel"
              label="数据分级"
              style={{ flex: 1 }}
              rules={[{ required: true, message: '请选择数据分级' }]}
            >
              <Select options={DATA_LEVEL_OPTIONS} />
            </Form.Item>
            <Form.Item name="owner" label="负责人" style={{ flex: 1 }}>
              <Input placeholder="可选" />
            </Form.Item>
          </Space>
          <Form.List name="columns">
            {(fields, { add, remove }) => (
              <div style={{ marginBottom: 8 }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 8,
                  }}
                >
                  <Typography.Text strong>字段清单（可选）</Typography.Text>
                  <Button
                    size="small"
                    icon={<Plus size={14} />}
                    onClick={() => add({ dataType: 'string', dataLevel: 'L2' })}
                  >
                    添加字段
                  </Button>
                </div>
                {fields.map(({ key, name, ...restField }) => (
                  <Space key={key} align="baseline" style={{ display: 'flex' }}>
                    <Form.Item
                      {...restField}
                      name={[name, 'colCode']}
                      rules={[
                        { required: true, message: '请输入字段编码' },
                        {
                          pattern: /^[a-z][a-z0-9_]{1,63}$/,
                          message: '小写字母开头',
                        },
                      ]}
                      style={{ marginBottom: 8 }}
                    >
                      <Input placeholder="字段编码" style={{ width: 170 }} />
                    </Form.Item>
                    <Form.Item
                      {...restField}
                      name={[name, 'colName']}
                      rules={[{ required: true, message: '请输入字段名称' }]}
                      style={{ marginBottom: 8 }}
                    >
                      <Input placeholder="字段名称" style={{ width: 170 }} />
                    </Form.Item>
                    <Form.Item
                      {...restField}
                      name={[name, 'dataType']}
                      style={{ marginBottom: 8 }}
                    >
                      <Select options={DATA_TYPE_OPTIONS} style={{ width: 100 }} />
                    </Form.Item>
                    <Form.Item
                      {...restField}
                      name={[name, 'dataLevel']}
                      style={{ marginBottom: 8 }}
                    >
                      <Select
                        options={DATA_LEVEL_OPTIONS}
                        placeholder="分级"
                        style={{ width: 120 }}
                      />
                    </Form.Item>
                    <Form.Item
                      {...restField}
                      name={[name, 'length']}
                      style={{ marginBottom: 8 }}
                    >
                      <InputNumber
                        min={1}
                        max={512}
                        placeholder="长度"
                        style={{ width: 90 }}
                      />
                    </Form.Item>
                    <Button
                      type="text"
                      danger
                      icon={<MinusCircle size={16} />}
                      onClick={() => remove(name)}
                    />
                  </Space>
                ))}
                {fields.length === 0 ? (
                  <Typography.Text type="secondary">
                    未添加字段，可稍后由采集或导入补齐
                  </Typography.Text>
                ) : null}
              </div>
            )}
          </Form.List>
        </Form>
      </Modal>

      <Modal
        title="编辑元数据"
        open={Boolean(editing)}
        onCancel={() => setEditing(null)}
        onOk={submitEdit}
        width={480}
        destroyOnHidden
      >
        <Form form={editForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            name="entityName"
            label="实体名称"
            rules={[{ required: true, message: '请输入实体名称' }]}
          >
            <Input />
          </Form.Item>
          <Form.Item name="owner" label="负责人">
            <Input placeholder="可选" />
          </Form.Item>
          <Form.Item
            name="dataLevel"
            label="数据分级"
            rules={[{ required: true, message: '请选择数据分级' }]}
          >
            <Select options={DATA_LEVEL_OPTIONS} />
          </Form.Item>
          <Form.Item name="qualityScore" label="质量分（0-100）">
            <InputNumber min={0} max={100} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title={`元数据详情 · ${detail?.entityName ?? ''}`}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        width={900}
        destroyOnHidden
        loading={detailLoading}
        extra={
          <Button
            icon={<RefreshCw size={14} />}
            onClick={refreshDetail}
          >
            刷新
          </Button>
        }
      >
        {detail ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="实体编码">{detail.entityCode}</Descriptions.Item>
              <Descriptions.Item label="实体名称">{detail.entityName}</Descriptions.Item>
              <Descriptions.Item label="数据源">
                {detail.sourceName || detail.sourceId}
              </Descriptions.Item>
              <Descriptions.Item label="iTop 类">
                {detail.itopClass || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="数据分级">
                {renderDataLevel(detail.dataLevel)}
              </Descriptions.Item>
              <Descriptions.Item label="负责人">{detail.owner || '-'}</Descriptions.Item>
              <Descriptions.Item label="质量分">
                {detail.qualityScore ?? '-'}
              </Descriptions.Item>
              <Descriptions.Item label="最近同步">
                {detail.lastSyncTime || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="字段数">{detail.columns.length}</Descriptions.Item>
            </Descriptions>

            <div>
              <Typography.Text strong style={{ marginRight: 12 }}>
                标签
              </Typography.Text>
              {canWrite ? (
                <Space.Compact style={{ width: 360, marginRight: 12 }}>
                  <Select
                    mode="multiple"
                    style={{ width: '100%' }}
                    placeholder="选择标签"
                    value={selectedTagIds}
                    options={tagOptions}
                    onChange={(value) => setSelectedTagIds(value)}
                  />
                  <Button type="primary" loading={savingTags} onClick={saveTags}>
                    保存
                  </Button>
                </Space.Compact>
              ) : null}
              <Space size={4} wrap style={{ marginTop: 8 }}>
                {detail.tags.map((tag) => (
                  <Tag key={tag.id} color={tag.color || undefined}>
                    {tag.tagName}
                  </Tag>
                ))}
                {detail.tags.length === 0 ? (
                  <Typography.Text type="secondary">暂无标签</Typography.Text>
                ) : null}
              </Space>
            </div>

            <Table<MetadataColumn>
              rowKey="id"
              size="small"
              title={() => `字段清单（${detail.columns.length}）`}
              dataSource={detail.columns}
              pagination={false}
              columns={columnColumns}
            />
          </Space>
        ) : null}
      </Drawer>
    </PageContainer>
  );
};

export default MetadataRegistry;
