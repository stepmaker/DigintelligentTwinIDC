import { PlusOutlined, ThunderboltFilled } from '@ant-design/icons';
import type { ActionType, ProColumns } from '@ant-design/pro-components';
import {
  ModalForm,
  PageContainer,
  ProFormSelect,
  ProTable,
} from '@ant-design/pro-components';
import type { TableColumnsType } from 'antd';
import { Button, Form, message, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useGovernanceIdentity } from '@/hooks/useGovernanceIdentity';
import { usePermission } from '@/hooks/usePermission';
import { PERMISSIONS } from '@/services/admin';
import {
  createMappings,
  deleteMapping,
  type EntityModel,
  getDefaultMappings,
  getEntityModels,
  getMappings,
  getModelingConstants,
  type ModelingConstants,
  type ModelMappingRow,
  validateMappings,
} from '@/services/governance/modeling';

const ITOP_CLASS_LABEL: Record<string, string> = {
  Rack: 'Rack（机柜）',
  Server: 'Server（服务器）',
  NetworkDevice: 'NetworkDevice（网络设备）',
};
const FALLBACK_CLASS_OPTIONS = ['Rack', 'Server', 'NetworkDevice'].map(
  (value) => ({
    label: ITOP_CLASS_LABEL[value] || value,
    value,
  }),
);
const DATA_TYPE_LABEL: Record<string, string> = {
  string: '字符串',
  number: '数值',
  datetime: '时间',
  boolean: '布尔',
};
const TRANSFORM_LABEL: Record<string, string> = {
  none: '无',
  trim: '去空格',
  upper: '转大写',
  lower: '转小写',
  itop_status: 'iTop状态映射',
};
const FALLBACK_DATA_TYPES = ['string', 'number', 'datetime', 'boolean'];
const FALLBACK_TRANSFORMS = ['none', 'trim', 'upper', 'lower', 'itop_status'];

interface MappingFormValues {
  localField: string;
  itopField: string;
  dataType: string;
  required: number;
  transform: string;
}

const rowColumns: TableColumnsType<MappingFormValues> = [
  { title: '本地字段', dataIndex: 'localField', width: 150 },
  { title: 'iTop 字段', dataIndex: 'itopField', width: 150 },
  {
    title: '数据类型',
    dataIndex: 'dataType',
    width: 100,
    render: (v) => DATA_TYPE_LABEL[v] ?? v,
  },
  {
    title: '必填',
    dataIndex: 'required',
    width: 90,
    render: (_, record) => (record.required ? <Tag color="red">是</Tag> : '否'),
  },
  {
    title: '转换规则',
    dataIndex: 'transform',
    width: 110,
    render: (v) => TRANSFORM_LABEL[v || 'none'] ?? (v || '无'),
  },
];

interface MappingValidateOutcome {
  valid: boolean;
  total: number;
  passed?: number;
  issues: { field: string; index?: number; message: string }[];
  details?: { index: number; issues: { field: string; message: string }[] }[];
}

const ModelingMapping: React.FC = () => {
  useGovernanceIdentity();
  const { hasPerm } = usePermission();
  const canWrite = hasPerm(PERMISSIONS.GOVERNANCE_WRITE);

  const actionRef = useRef<ActionType | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [entityOptions, setEntityOptions] = useState<
    { value: string; label: string; itopClass?: string | null }[]
  >([]);
  const [entityCode, setEntityCode] = useState<string>('');
  const [itopClass, setItopClass] = useState<string>('');
  const [rows, setRows] = useState<MappingFormValues[]>([]);
  const [validated, setValidated] = useState<MappingValidateOutcome | null>(
    null,
  );
  const [loadingDefaults, setLoadingDefaults] = useState(false);
  const [constants, setConstants] = useState<ModelingConstants | null>(null);

  useEffect(() => {
    getEntityModels({ pageSize: 200 }).then((result) => {
      setEntityOptions(
        result.list.map((item: EntityModel) => ({
          value: item.entityCode,
          label: `${item.entityCode} · ${item.entityName}`,
          itopClass: item.itopClass,
        })),
      );
    });
    getModelingConstants()
      .then(setConstants)
      .catch(() => {
        // 常量接口不可用时回退到内置选项
      });
  }, []);

  // 目标实体需与所选 iTop 类兼容（未声明 iTop 类的实体不过滤）
  const formEntityOptions = itopClass
    ? entityOptions.filter(
        (item) => !item.itopClass || item.itopClass === itopClass,
      )
    : entityOptions;

  const classOptions = constants?.itopFieldsByClass
    ? Object.keys(constants.itopFieldsByClass).map((value) => ({
        label: ITOP_CLASS_LABEL[value] || value,
        value,
      }))
    : FALLBACK_CLASS_OPTIONS;
  const localFieldOptions = (constants?.localFields ?? []).map((item) => ({
    label: `${item.key}（${item.type}）`,
    value: item.key,
  }));
  const dataTypeOptions = (
    constants?.dataTypes?.length ? constants.dataTypes : FALLBACK_DATA_TYPES
  ).map((value) => ({ label: DATA_TYPE_LABEL[value] ?? value, value }));
  const transformOptions = (
    constants?.transforms?.length ? constants.transforms : FALLBACK_TRANSFORMS
  ).map((value) => ({ label: TRANSFORM_LABEL[value] ?? value, value }));
  const itopFieldOptions =
    itopClass && constants?.itopFieldsByClass?.[itopClass]
      ? constants.itopFieldsByClass[itopClass].map((value) => ({
          label: value,
          value,
        }))
      : [];

  const loadDefaults = async () => {
    if (!itopClass) {
      message.warning('请先选择 iTop 类');
      return;
    }
    setLoadingDefaults(true);
    try {
      const defaults = await getDefaultMappings(itopClass);
      setRows(
        defaults.map((row) => ({
          localField: row.localField,
          itopField: row.itopField,
          dataType: row.dataType,
          required: row.required ? 1 : 0,
          transform: row.transform || 'none',
        })),
      );
      message.success(`已加载内置默认映射（${defaults.length} 条）`);
    } catch (error) {
      message.warning((error as Error).message);
    } finally {
      setLoadingDefaults(false);
    }
  };

  const addRow = () => {
    setRows([
      ...rows,
      {
        localField: '',
        itopField: '',
        dataType: 'string',
        required: 0,
        transform: 'none',
      },
    ]);
  };

  const runValidate = async () => {
    if (rows.length === 0) {
      message.warning('暂无映射');
      return;
    }
    try {
      const result = await validateMappings(
        rows.map((row) => ({
          entityCode,
          localField: row.localField,
          itopClass,
          itopField: row.itopField,
          dataType: row.dataType,
          required: row.required ? 1 : 0,
          transform: row.transform,
        })),
      );
      setValidated(result);
      if (result.valid) {
        message.success(`${result.passed}/${result.total} 条映射校验通过`);
      } else {
        message.error(
          `${result.total - (result.passed ?? 0)}/${result.total} 条存在问题`,
        );
      }
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const columns: ProColumns<ModelMappingRow>[] = [
    {
      title: '实体',
      dataIndex: 'entityCode',
      width: 120,
      valueType: 'select',
      fieldProps: { options: entityOptions },
      render: (_, record) => record.entityCode,
    },
    {
      title: 'iTop 类',
      dataIndex: 'itopClass',
      width: 140,
      valueType: 'select',
      fieldProps: { options: classOptions },
    },
    {
      title: '本地字段',
      dataIndex: 'localField',
      width: 150,
    },
    {
      title: 'iTop 字段',
      dataIndex: 'itopField',
      width: 150,
    },
    {
      title: '数据类型',
      dataIndex: 'dataType',
      width: 100,
      hideInSearch: true,
      render: (v) => DATA_TYPE_LABEL[v] ?? v,
    },
    {
      title: '必填',
      dataIndex: 'required',
      width: 80,
      hideInSearch: true,
      render: (_, record) =>
        record.required ? <Tag color="red">是</Tag> : '否',
    },
    {
      title: '转换规则',
      dataIndex: 'transform',
      width: 110,
      hideInSearch: true,
      render: (v) => TRANSFORM_LABEL[v || 'none'] ?? (v || '无'),
    },
    {
      title: '版本',
      dataIndex: 'version',
      width: 70,
      hideInSearch: true,
      render: (_, record) => <Tag color="geekblue">v{record.version}</Tag>,
    },
    {
      title: '操作',
      valueType: 'option',
      width: 100,
      render: (_, record) =>
        canWrite
          ? [
              <Button
                key="delete"
                type="link"
                size="small"
                danger
                onClick={async () => {
                  try {
                    await deleteMapping(record.id);
                    message.success('已停用');
                    actionRef.current?.reload();
                  } catch (error) {
                    message.error((error as Error).message);
                  }
                }}
              >
                停用
              </Button>,
            ]
          : null,
    },
  ];

  return (
    <PageContainer subTitle="打通 iTop Class ↔ 治理模型，支持批量校验与版本管理">
      <ProTable<ModelMappingRow>
        rowKey="id"
        actionRef={actionRef}
        columns={columns}
        headerTitle="字段映射"
        search={{ labelWidth: 'auto' }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
        request={async (params) => {
          try {
            const result = await getMappings({
              page: params.current,
              pageSize: params.pageSize,
              entityCode: params.entityCode,
              itopClass: params.itopClass,
              activeVersion: params.activeVersion as 1 | undefined,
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
                    setEntityCode('');
                    setItopClass('');
                    setRows([]);
                    setValidated(null);
                    setOpen(true);
                  }}
                >
                  新增映射
                </Button>,
              ]
            : []
        }
      />

      <ModalForm
        title="配置字段映射（可批量，版本自动递增）"
        open={open}
        modalProps={{
          onCancel: () => setOpen(false),
          width: 1000,
          destroyOnClose: true,
        }}
        submitter={canWrite ? undefined : false}
        onFinish={async () => {
          try {
            const validation = await validateMappings(
              rows.map((row) => ({
                entityCode,
                localField: row.localField,
                itopClass,
                itopField: row.itopField,
                dataType: row.dataType,
                required: row.required ? 1 : 0,
                transform: row.transform,
              })),
            );
            if (!validation.valid) {
              message.error('存在非法条目，请先校验修复');
              return false;
            }
            const result = await createMappings(
              rows.map((row) => ({
                entityCode,
                localField: row.localField,
                itopClass,
                itopField: row.itopField,
                dataType: row.dataType,
                required: row.required ? 1 : 0,
                transform: row.transform,
              })),
            );
            message.success(`已创建 ${result.count} 条映射`);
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
          <Space>
            <ProFormSelect
              name="entityCode"
              label="目标实体"
              width="md"
              options={formEntityOptions}
              rules={[{ required: true, message: '请先建实体模型' }]}
              fieldProps={{
                onChange: (value) => setEntityCode(value as string),
                value: entityCode,
              }}
            />
            <ProFormSelect
              name="itopClass"
              label="iTop 类"
              width="md"
              options={classOptions}
              rules={[{ required: true }]}
              fieldProps={{
                onChange: (value) => setItopClass(value as string),
                value: itopClass,
              }}
            />
            <Button
              icon={<ThunderboltFilled />}
              loading={loadingDefaults}
              onClick={loadDefaults}
            >
              加载默认映射
            </Button>
            <Button onClick={addRow}>+ 新增行</Button>
            <Button type="dashed" onClick={runValidate}>
              校验
            </Button>
          </Space>

          <Space direction="vertical" size="small" style={{ width: '100%' }}>
            {rows.map((row, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: 可编辑行无业务主键，索引即行序标识
                key={index}
                style={{ display: 'flex', gap: 8, width: '100%' }}
              >
                <Form.Item style={{ margin: 0, width: 180 }}>
                  <select
                    value={row.localField}
                    onChange={(e) => {
                      const next = [...rows];
                      const value = e.target.value;
                      const declared = constants?.localFields.find(
                        (item) => item.key === value,
                      )?.type;
                      next[index] = {
                        ...next[index],
                        localField: value,
                        ...(declared ? { dataType: declared } : {}),
                      };
                      setRows(next);
                    }}
                    style={{ width: '100%', padding: '4px 8px' }}
                  >
                    <option value="">选择本地字段</option>
                    {localFieldOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </Form.Item>
                <Form.Item style={{ margin: 0, width: 180 }}>
                  <select
                    value={row.itopField}
                    onChange={(e) => {
                      const next = [...rows];
                      next[index] = {
                        ...next[index],
                        itopField: e.target.value,
                      };
                      setRows(next);
                    }}
                    style={{ width: '100%', padding: '4px 8px' }}
                  >
                    <option value="">选择 iTop 字段</option>
                    {itopFieldOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </Form.Item>
                <Form.Item style={{ margin: 0, width: 120 }}>
                  <select
                    value={row.dataType}
                    onChange={(e) => {
                      const next = [...rows];
                      next[index] = {
                        ...next[index],
                        dataType: e.target.value,
                      };
                      setRows(next);
                    }}
                    style={{ width: '100%', padding: '4px 8px' }}
                  >
                    {dataTypeOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </Form.Item>
                <Form.Item style={{ margin: 0, width: 90 }}>
                  <select
                    value={String(row.required)}
                    onChange={(e) => {
                      const next = [...rows];
                      next[index] = {
                        ...next[index],
                        required: Number(e.target.value),
                      };
                      setRows(next);
                    }}
                    style={{ width: '100%', padding: '4px 8px' }}
                  >
                    <option value="0">可选</option>
                    <option value="1">必填</option>
                  </select>
                </Form.Item>
                <Form.Item style={{ margin: 0, width: 110 }}>
                  <select
                    value={row.transform}
                    onChange={(e) => {
                      const next = [...rows];
                      next[index] = {
                        ...next[index],
                        transform: e.target.value,
                      };
                      setRows(next);
                    }}
                    style={{ width: '100%', padding: '4px 8px' }}
                  >
                    {transformOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </Form.Item>
                <Button
                  danger
                  onClick={() => setRows(rows.filter((_, i) => i !== index))}
                >
                  删除
                </Button>
              </div>
            ))}
            {rows.length === 0 ? (
              <Typography.Text type="secondary">
                先建实体与选择 iTop
                类；可点"加载默认映射"用内置基线，或手动新增行。
              </Typography.Text>
            ) : null}
          </Space>

          {validated ? (
            validated.valid ? (
              <Tag color="green">
                ✓ {validated.passed}/{validated.total} 校验通过
              </Tag>
            ) : (
              <Space direction="vertical" size={4} style={{ width: '100%' }}>
                <Tag color="red">
                  ✗ {validated.total - (validated.passed ?? 0)}/
                  {validated.total} 条存在问题
                </Tag>
                {validated.issues?.map((issue, idx) => (
                  <Typography.Text
                    // biome-ignore lint/suspicious/noArrayIndexKey: 校验问题为临时结果，无稳定 id
                    key={idx}
                    type="danger"
                    style={{ marginLeft: 12 }}
                  >
                    · 行 {issue.index ?? '-'} / {issue.field}: {issue.message}
                  </Typography.Text>
                ))}
              </Space>
            )
          ) : null}

          {rows.length > 0 ? (
            <Table<MappingFormValues>
              rowKey={(_, index) => String(index)}
              size="small"
              dataSource={rows}
              columns={rowColumns}
              pagination={false}
              title={() => '当前快照'}
              locale={{ emptyText: '无数据' }}
            />
          ) : null}
        </Space>
      </ModalForm>
    </PageContainer>
  );
};

export default ModelingMapping;
