import {
  AutoComplete,
  Form,
  Input,
  Modal,
  Row,
  Col,
  Select,
  Switch,
} from 'antd';
import { useEffect } from 'react';
import {
  DATA_STANDARD_CATEGORIES,
  DATA_STANDARD_DOMAINS,
  DATA_STANDARD_TYPES,
} from '@/services/admin';
import type {
  DataStandard,
  DataStandardDomain,
} from '@/services/admin';
import type { DataStandardInput } from '@/services/admin/dataStandard';

interface Props {
  open: boolean;
  editing: DataStandard | null;
  defaultDomain: DataStandardDomain;
  onCancel: () => void;
  onSubmit: (values: DataStandardInput) => void;
}

const DataStandardFormModal: React.FC<Props> = ({
  open,
  editing,
  defaultDomain,
  onCancel,
  onSubmit,
}) => {
  const [form] = Form.useForm<DataStandardInput>();
  const domain = Form.useWatch('domain', form) ?? defaultDomain;
  const dataType = Form.useWatch('dataType', form);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(
      editing ?? {
        domain: defaultDomain,
        code: '',
        name: '',
        category: (DATA_STANDARD_CATEGORIES[defaultDomain] ?? [])[0],
        dataType: 'string',
        unit: '',
        valueRange: '',
        required: false,
        enabled: true,
        version: 'V1.0',
        description: '',
      },
    );
  }, [open, editing, defaultDomain, form]);

  const handleOk = async () => {
    const values = await form.validateFields();
    onSubmit({
      ...values,
      code: values.code.trim(),
      name: values.name.trim(),
      category: values.category.trim(),
    });
  };

  const categoryOptions = [
    ...new Set([
      ...(DATA_STANDARD_CATEGORIES[domain] ?? []),
      ...(editing?.domain === domain && editing.category ? [editing.category] : []),
    ]),
  ].map((value) => ({ value }));

  return (
    <Modal
      title={editing ? '编辑数据标准' : '新建数据标准'}
      open={open}
      width={720}
      onCancel={onCancel}
      onOk={handleOk}
      okText="保存"
      destroyOnClose
    >
      <Form form={form} layout="vertical">
        <Row gutter={16}>
          <Col span={12}>
            <Form.Item
              name="domain"
              label="数据域"
              rules={[{ required: true, message: '请选择数据域' }]}
            >
              <Select
                options={DATA_STANDARD_DOMAINS.map((item) => ({
                  value: item.value,
                  label: item.label,
                }))}
                onChange={() => form.setFieldValue('category', undefined)}
              />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="category"
              label="标准分类"
              rules={[{ required: true, message: '请选择或输入分类' }]}
            >
              <AutoComplete
                options={categoryOptions}
                placeholder="如：基础属性"
                filterOption={(input, option) =>
                  String(option?.value ?? '')
                    .toLowerCase()
                    .includes(input.toLowerCase())
                }
              />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={16}>
          <Col span={12}>
            <Form.Item
              name="code"
              label="标准编码"
              tooltip="同一数据域内唯一，如 room_code"
              rules={[
                { required: true, message: '请输入标准编码' },
                {
                  pattern: /^[A-Za-z][\w.-]*$/,
                  message: '需以字母开头，仅支持字母、数字、下划线、点与中划线',
                },
              ]}
            >
              <Input placeholder="如：room_code" />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="name"
              label="标准名称"
              rules={[{ required: true, message: '请输入标准名称' }]}
            >
              <Input placeholder="如：机房编码" />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={16}>
          <Col span={8}>
            <Form.Item
              name="dataType"
              label="数据类型"
              rules={[{ required: true, message: '请选择数据类型' }]}
            >
              <Select options={DATA_STANDARD_TYPES} />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="unit" label="计量单位">
              <Input placeholder="如：℃ / kW / Mbps" />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="version" label="标准版本">
              <Input placeholder="如：V1.0" />
            </Form.Item>
          </Col>
        </Row>

        <Form.Item
          name="valueRange"
          label="取值范围 / 枚举值"
          tooltip="数值区间如 18-27；枚举值使用 | 分隔，如 单相|三相"
          rules={
            dataType === 'enum'
              ? [{ required: true, message: '枚举类型必须填写枚举值' }]
              : []
          }
        >
          <Input placeholder="如：18-27 或 A级|B级|C级" />
        </Form.Item>

        <Row gutter={16}>
          <Col span={8}>
            <Form.Item name="required" label="是否必填" valuePropName="checked">
              <Switch checkedChildren="必填" unCheckedChildren="选填" />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="enabled" label="启用状态" valuePropName="checked">
              <Switch checkedChildren="启用" unCheckedChildren="停用" />
            </Form.Item>
          </Col>
        </Row>

        <Form.Item name="description" label="标准说明">
          <Input.TextArea rows={3} placeholder="描述该标准的业务含义与使用约束" />
        </Form.Item>
      </Form>
    </Modal>
  );
};

export default DataStandardFormModal;
