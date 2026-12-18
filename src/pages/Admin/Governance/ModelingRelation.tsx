import { PageContainer, ProFormSelect, ProFormText } from '@ant-design/pro-components';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import { ModalForm, ProTable } from '@ant-design/pro-components';
import { Button, message, Space, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createRelationModel,
  deleteRelationModel,
  getEntityModels,
  getRelationModels,
  updateRelationModel,
  type EntityModel,
  type RelationModel,
} from '@/services/governance/modeling';

const RELATION_TYPE_LABEL: Record<string, string> = {
  contains: '包含',
  connects: '连接',
  deployed: '部署',
  depends: '依赖',
  links: '关联',
  references: '引用',
};
const RELATION_TYPES = Object.entries(RELATION_TYPE_LABEL).map(([value, label]) => ({ value, label }));

const ModelingRelation: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const [editing, setEditing] = useState<RelationModel | null>(null);
  const [open, setOpen] = useState(false);
  const [entityOptions, setEntityOptions] = useState<{ value: string; label: string }[]>([]);

  useEffect(() => {
    getEntityModels({ pageSize: 200 }).then((result) => {
      setEntityOptions(
        result.list.map((item: EntityModel) => ({
          value: item.entityCode,
          label: `${item.entityCode} · ${item.entityName}`,
        })),
      );
    });
  }, []);

  const columns: ProColumns<RelationModel>[] = [
    {
      title: '关系编码',
      dataIndex: 'relationCode',
      width: 160,
      copyable: true,
      render: (_: unknown, record: RelationModel) => <Tag color="purple">{record.relationCode}</Tag>,
    },
    {
      title: '关系名称',
      dataIndex: 'relationName',
      width: 140,
    },
    {
      title: '父实体',
      dataIndex: 'parentEntity',
      width: 140,
      render: (_: unknown, record: RelationModel) => record.parentEntity,
    },
    {
      title: '子实体',
      dataIndex: 'childEntity',
      width: 140,
      render: (_: unknown, record: RelationModel) => record.childEntity,
    },
    {
      title: '关系类型',
      dataIndex: 'relationType',
      width: 100,
      valueType: 'select',
      fieldProps: { options: RELATION_TYPES },
      render: (_: unknown, record: RelationModel) => RELATION_TYPE_LABEL[record.relationType] || record.relationType,
    },
    {
      title: '操作',
      valueType: 'option',
      width: 100,
      hideInSearch: true,
      render: (_: unknown, record: RelationModel) => [
        <Button key="edit" type="link" size="small" onClick={() => { setEditing(record); setOpen(true); }}>
          编辑
        </Button>,
        canWrite ? (
          <Button
            key="delete"
            type="link"
            size="small"
            danger
            onClick={async () => {
              try {
                await deleteRelationModel(record.id);
                message.success('已停用');
                actionRef.current?.reload();
              } catch (error) {
                message.error((error as Error).message);
              }
            }}
          >
            停用
          </Button>
        ) : null,
      ],
    },
  ];

  return (
    <PageContainer subTitle="刻画实体之间的拓扑关系，支撑数据地图与血缘的基础">
      <ProTable<RelationModel>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="关系模型"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getRelationModels({
              page: params.current,
              pageSize: params.pageSize,
              parentEntity: params.parentEntity,
              childEntity: params.childEntity,
              relationType: params.relationType,
              keyword: params.keyword,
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
                  onClick={() => {
                    setEditing(null);
                    setOpen(true);
                  }}
                >
                  新增关系
                </Button>,
              ]
            : []
        }
      />

      <ModalForm
        title={editing ? `编辑关系 · ${editing.relationCode}` : '新增关系'}
        open={open}
        modalProps={{ onCancel: () => setOpen(false), destroyOnClose: true }}
        initialValues={editing || { relationType: 'contains' }}
        onFinish={async (values) => {
          try {
            if (editing) {
              await updateRelationModel(editing.id, values as Partial<RelationModel>);
              message.success('已更新');
            } else {
              await createRelationModel(values as Omit<RelationModel, 'id' | 'createTime' | 'updateTime'>);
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
            name="relationCode"
            label="关系编码"
            disabled={Boolean(editing)}
            rules={[{ required: true, pattern: /^[a-z][a-z0-9_]{1,63}$/, message: '需为小写字母开头的编码' }]}
          />
          <ProFormText name="relationName" label="关系名称" rules={[{ required: true }]} />
          <ProFormSelect
            name="parentEntity"
            label="父实体"
            options={entityOptions}
            rules={[{ required: true }]}
          />
          <ProFormSelect
            name="childEntity"
            label="子实体"
            options={entityOptions}
            rules={[{ required: true }]}
          />
          <ProFormSelect
            name="relationType"
            label="关系类型"
            options={RELATION_TYPES}
            rules={[{ required: true }]}
          />
        </Space>
      </ModalForm>
    </PageContainer>
  );
};

export default ModelingRelation;
