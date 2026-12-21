import { PageContainer, ProTable } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { Button, Form, Input, InputNumber, message, Modal, Popconfirm, Select, Tag } from 'antd';
import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createDataAsset,
  DATA_LEVEL_OPTIONS,
  deleteDataAsset,
  getDataAssets,
  SHARE_TYPE_OPTIONS,
  updateDataAsset,
  type DataAsset,
  type DataAssetQuery,
} from '@/services/governance/systematization';

const LEVEL_COLOR: Record<string, string> = { L1: 'green', L2: 'blue', L3: 'orange', L4: 'red' };
const SHARE_LABEL = Object.fromEntries(SHARE_TYPE_OPTIONS.map((item) => [item.value, item.label]));

const SystemAssetCatalog: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);
  const actionRef = useRef<ActionType | undefined>(undefined);
  const [form] = Form.useForm<DataAsset>();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<DataAsset | null>(null);

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ dataLevel: 'L2', shareType: 'internal', status: 1 });
    setOpen(true);
  };

  const openEdit = (record: DataAsset) => {
    setEditing(record);
    form.setFieldsValue(record);
    setOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    try {
      if (editing) {
        await updateDataAsset(editing.id, values);
        message.success('数据资产已更新');
      } else {
        await createDataAsset(values);
        message.success('数据资产已创建');
      }
      setOpen(false);
      actionRef.current?.reload();
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const columns: ProColumns<DataAsset>[] = [
    { title: '关键字', dataIndex: 'keyword', hideInTable: true, fieldProps: { placeholder: '编码 / 名称 / 责任人' } },
    {
      title: '分级',
      dataIndex: 'dataLevel',
      width: 100,
      valueEnum: Object.fromEntries(DATA_LEVEL_OPTIONS.map((item) => [item.value, { text: item.label }])),
      render: (_, record) => {
        const item = DATA_LEVEL_OPTIONS.find((o) => o.value === record.dataLevel);
        return <Tag color={LEVEL_COLOR[record.dataLevel]}>{item?.label ?? record.dataLevel}</Tag>;
      },
    },
    { title: '资产编码', dataIndex: 'assetCode', width: 170, copyable: true },
    { title: '资产名称', dataIndex: 'assetName', width: 180 },
    { title: '实体', dataIndex: 'entityCode', width: 110 },
    { title: '责任人', dataIndex: 'owner', width: 110 },
    { title: '归属部门', dataIndex: 'ownerDept', width: 110 },
    { title: '来源系统', dataIndex: 'sourceSystem', width: 110 },
    {
      title: '共享方式',
      dataIndex: 'shareType',
      hideInSearch: true,
      width: 110,
      render: (_, record) => SHARE_LABEL[record.shareType] || record.shareType,
    },
    {
      title: '估值',
      dataIndex: 'valueAmount',
      hideInSearch: true,
      width: 130,
      render: (_, record) =>
        record.valueAmount === null || record.valueAmount === undefined
          ? '-'
          : `${record.valueAmount} ${record.valueUnit || ''}`,
    },
    { title: '数据量', dataIndex: 'volumeRows', hideInSearch: true, width: 100 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      valueEnum: { '1': { text: '启用' }, '0': { text: '停用' } },
      render: (_, record) => (record.status === 1 ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 130,
      render: (_, record) =>
        canWrite
          ? [
              <Button key="edit" type="link" size="small" onClick={() => openEdit(record)}>
                编辑
              </Button>,
              <Popconfirm
                key="delete"
                title="确认删除该数据资产？"
                onConfirm={async () => {
                  await deleteDataAsset(record.id);
                  message.success('已删除');
                  actionRef.current?.reload();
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
    <PageContainer subTitle="资源到资产：明确责任人、确权范围与估值要素">
      <ProTable<DataAsset, DataAssetQuery>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="数据资产目录"
        search={{ labelWidth: 'auto' }}
        scroll={{ x: 1400 }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getDataAssets({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              dataLevel: params.dataLevel,
              status: params.status === undefined ? undefined : Number(params.status),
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
                <Button key="add" type="primary" icon={<Plus size={16} />} onClick={openCreate}>
                  新建资产
                </Button>,
              ]
            : []
        }
      />

      <Modal title={editing ? '编辑数据资产' : '新建数据资产'} open={open} onCancel={() => setOpen(false)} onOk={submit} width={680} destroyOnHidden>
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item name="assetCode" label="资产编码" rules={[{ required: true, message: '请输入资产编码' }]}>
            <Input placeholder="DA_SERVER_MASTER" disabled={Boolean(editing)} />
          </Form.Item>
          <Form.Item name="assetName" label="资产名称" rules={[{ required: true, message: '请输入资产名称' }]}>
            <Input placeholder="服务器资产主数据" />
          </Form.Item>
          <Form.Item name="owner" label="资产责任人" rules={[{ required: true, message: '请输入责任人' }]}>
            <Input placeholder="张三" />
          </Form.Item>
          <Form.Item name="entityCode" label="对应实体">
            <Select
              allowClear
              options={[
                { label: '机房', value: 'datacenter' },
                { label: '机柜', value: 'cabinet' },
                { label: '设备', value: 'device' },
                { label: '服务器', value: 'server' },
                { label: '网络设备', value: 'network_device' },
              ]}
            />
          </Form.Item>
          <Form.Item name="ownerDept" label="归属部门"><Input /></Form.Item>
          <Form.Item name="sourceSystem" label="来源系统"><Input placeholder="itop" /></Form.Item>
          <Form.Item name="dataLevel" label="数据分级" rules={[{ required: true }]}>
            <Select options={DATA_LEVEL_OPTIONS} />
          </Form.Item>
          <Form.Item name="shareType" label="共享方式" rules={[{ required: true }]}>
            <Select options={SHARE_TYPE_OPTIONS} />
          </Form.Item>
          <Form.Item name="valueMethod" label="估值方法">
            <Select
              allowClear
              options={[
                { label: '成本法', value: 'cost' },
                { label: '市场法', value: 'market' },
                { label: '收益法', value: 'income' },
              ]}
            />
          </Form.Item>
          <Form.Item name="valueAmount" label="估值金额"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="valueUnit" label="估值单位"><Input placeholder="元" /></Form.Item>
          <Form.Item name="updateFrequency" label="更新频率"><Input placeholder="每日 / 实时" /></Form.Item>
          <Form.Item name="volumeRows" label="数据量（条）"><InputNumber style={{ width: '100%' }} min={0} /></Form.Item>
          <Form.Item name="status" label="状态">
            <Select options={[{ label: '启用', value: 1 }, { label: '停用', value: 0 }]} />
          </Form.Item>
          <Form.Item name="remark" label="备注"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

export default SystemAssetCatalog;
