import { PlusOutlined } from '@ant-design/icons';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  ModalForm,
  PageContainer,
  ProFormSelect,
  ProFormText,
  ProTable,
} from '@ant-design/pro-components';
import { Button, message, Space, Tag } from 'antd';
import { useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createEntityModel,
  deleteEntityModel,
  type EntityModel,
  getEntityModels,
  updateEntityModel,
} from '@/services/governance/modeling';

const ITOP_CLASS_OPTIONS = [
  { label: 'Datacenter（机房）', value: 'Datacenter' },
  { label: 'Rack（机柜）', value: 'Rack' },
  { label: 'Server（服务器）', value: 'Server' },
  { label: 'NetworkDevice（网络设备）', value: 'NetworkDevice' },
  { label: 'PhysicalInterface（端口）', value: 'PhysicalInterface' },
  {
    label: 'lnkConnectableCIToNetworkDevice（连接）',
    value: 'lnkConnectableCIToNetworkDevice',
  },
];

const ModelingEntity: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const [editing, setEditing] = useState<EntityModel | null>(null);
  const [open, setOpen] = useState(false);

  const openCreate = () => {
    setEditing(null);
    setOpen(true);
  };
  const openEdit = (row: EntityModel) => {
    setEditing(row);
    setOpen(true);
  };

  const columns: ProColumns<EntityModel>[] = [
    {
      title: '关键字',
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: 'entityCode / entityName' },
    },
    {
      title: '实体编码',
      dataIndex: 'entityCode',
      width: 140,
      copyable: true,
      render: (_: unknown, record: EntityModel) => (
        <Tag color="blue">{record.entityCode}</Tag>
      ),
    },
    {
      title: '实体名称',
      dataIndex: 'entityName',
      width: 150,
    },
    {
      title: 'iTop 类',
      dataIndex: 'itopClass',
      width: 160,
      valueType: 'select',
      fieldProps: { options: ITOP_CLASS_OPTIONS },
      render: (_: unknown, record: EntityModel) => record.itopClass || '-',
    },
    {
      title: '描述',
      dataIndex: 'description',
      ellipsis: true,
      hideInSearch: true,
      render: (_: unknown, record: EntityModel) => record.description || '-',
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      valueType: 'select',
      valueEnum: {
        0: { text: '停用', status: 'Default' },
        1: { text: '启用', status: 'Success' },
      },
    },
    {
      title: '更新时间',
      dataIndex: 'updateTime',
      width: 170,
      hideInSearch: true,
    },
  ];

  if (canWrite) {
    columns.push({
      title: '操作',
      valueType: 'option',
      width: 160,
      render: (_: unknown, record: EntityModel) => [
        <Button
          key="edit"
          type="link"
          size="small"
          onClick={() => openEdit(record)}
        >
          编辑
        </Button>,
        <Button
          key="delete"
          type="link"
          size="small"
          danger
          onClick={async () => {
            try {
              await deleteEntityModel(record.id);
              message.success('已停用');
              actionRef.current?.reload();
            } catch (error) {
              message.error((error as Error).message);
            }
          }}
        >
          停用
        </Button>,
      ],
    });
  }

  return (
    <PageContainer subTitle="定义治理侧的核心实体（机房/机柜/设备/网络等），作为关系与映射的基础">
      <ProTable<EntityModel>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="实体模型"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getEntityModels({
              page: params.current,
              pageSize: params.pageSize,
              keyword: params.keyword,
              entityCode: params.entityCode,
              itopClass: params.itopClass,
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
                  key="create"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={openCreate}
                >
                  新增实体
                </Button>,
              ]
            : []
        }
        options={{ density: true, fullScreen: true, setting: true }}
      />

      <ModalForm
        title={editing ? `编辑实体 · ${editing.entityCode}` : '新增实体'}
        open={open}
        modalProps={{ onCancel: () => setOpen(false), destroyOnClose: true }}
        initialValues={
          editing ? { ...editing, status: editing.status } : { status: 1 }
        }
        onFinish={async (values) => {
          try {
            if (editing) {
              await updateEntityModel(
                editing.id,
                values as Partial<EntityModel>,
              );
              message.success('已更新');
            } else {
              await createEntityModel(
                values as Omit<EntityModel, 'id' | 'createTime' | 'updateTime'>,
              );
              message.success('已创建');
            }
            setOpen(false);
            actionRef.current?.reload();
            return true;
          } catch (error) {
            message.error((error as Error).message);
            return false;
          }
        }}
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <ProFormText
            name="entityCode"
            label="实体编码"
            placeholder="小写字母开头，如 datacenter"
            disabled={Boolean(editing)}
            rules={[
              {
                required: true,
                pattern: /^[a-z][a-z0-9_]{1,63}$/,
                message: '需为小写字母开头的编码',
              },
            ]}
          />
          <ProFormText
            name="entityName"
            label="实体名称"
            rules={[{ required: true }]}
          />
          <ProFormSelect
            name="itopClass"
            label="iTop 类（可选）"
            options={ITOP_CLASS_OPTIONS}
            allowClear
          />
          <ProFormText name="description" label="描述" />
          <ProFormSelect
            name="status"
            label="状态"
            options={[
              { label: '启用', value: 1 },
              { label: '停用', value: 0 },
            ]}
          />
        </Space>
      </ModalForm>
    </PageContainer>
  );
};

export default ModelingEntity;
