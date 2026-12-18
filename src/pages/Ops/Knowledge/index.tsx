import { PageContainer } from '@ant-design/pro-components';
import { Button, Card, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag, message } from 'antd';
import { BookOpen, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createKnowledge,
  deleteKnowledge,
  getKnowledgeList,
  updateKnowledge,
  type OpsKnowledge,
} from '@/services/ops/knowledge';

const typeLabels: Record<string, string> = {
  sop: 'SOP',
  case: '故障案例',
  fault_tree: '故障树',
  config: '配置知识',
  manual: '手册/口径',
};
const statusLabels: Record<string, string> = { draft: '草稿', published: '已发布', archived: '已归档' };

const KnowledgePage: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [rows, setRows] = useState<OpsKnowledge[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [knowledgeType, setKnowledgeType] = useState<string>();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<OpsKnowledge | null>(null);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getKnowledgeList({ page, pageSize: 10, keyword: keyword || undefined, knowledgeType });
      setRows(result.list);
      setTotal(result.total);
    } catch (error) {
      message.error((error as Error).message || '知识加载失败');
    } finally {
      setLoading(false);
    }
  }, [page, keyword, knowledgeType]);

  useEffect(() => { load(); }, [load]);

  const openEditor = (record?: OpsKnowledge) => {
    setEditing(record || null);
    form.resetFields();
    form.setFieldsValue(record || {
      knowledgeType: 'sop', source: 'manual', status: 'draft', version: 1,
    });
    setModalOpen(true);
  };

  const submit = async () => {
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      if (editing) await updateKnowledge(editing.id, values);
      else await createKnowledge(values);
      message.success(editing ? '知识已更新并递增版本' : '知识已登记');
      setModalOpen(false);
      await load();
    } catch (error) {
      message.error((error as Error).message || '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const remove = async (id: number) => {
    try {
      await deleteKnowledge(id);
      message.success('知识已归档删除');
      await load();
    } catch (error) {
      message.error((error as Error).message || '删除失败');
    }
  };

  return (
    <PageContainer
      header={{ title: '运维知识', subTitle: <Space><BookOpen size={14} /><span>SOP、案例、故障树与配置知识统一版本管理</span></Space> }}
      extra={[<Button key="add" type="primary" icon={<Plus size={14} />} onClick={() => openEditor()}>登记知识</Button>]}
    >
      <Card>
        <Space wrap style={{ marginBottom: 16 }}>
          <Input.Search allowClear placeholder="标题、编号、关键词或正文" style={{ width: 300 }} onSearch={(value) => { setPage(1); setKeyword(value.trim()); }} />
          <Select allowClear placeholder="知识类型" style={{ width: 150 }} value={knowledgeType} onChange={(value) => { setPage(1); setKnowledgeType(value); }} options={Object.entries(typeLabels).map(([value, label]) => ({ value, label }))} />
          <Button icon={<RefreshCw size={14} />} onClick={load}>刷新</Button>
        </Space>
        <Table
          rowKey="id"
          loading={loading}
          dataSource={rows}
          pagination={{ current: page, pageSize: 10, total, onChange: setPage, showTotal: (count) => `共 ${count} 条` }}
          columns={[
            { title: '编号', dataIndex: 'knowledgeNo', width: 150 },
            { title: '标题', dataIndex: 'title', render: (value: string, record) => <div><div style={{ fontWeight: 500 }}>{value}</div><TypographyText>{record.keyword || '-'}</TypographyText></div> },
            { title: '类型', dataIndex: 'knowledgeType', width: 110, render: (value: string) => <Tag color="blue">{typeLabels[value] || value}</Tag> },
            { title: '场景', dataIndex: 'sceneCode', width: 90, render: (value?: string) => value || '通用' },
            { title: '状态', dataIndex: 'status', width: 90, render: (value: string) => <Tag color={value === 'published' ? 'green' : 'default'}>{statusLabels[value] || value}</Tag> },
            { title: '版本', dataIndex: 'version', width: 70, render: (value: number) => `v${value}` },
            { title: '操作', key: 'action', width: 170, render: (_: unknown, record) => <Space><Button type="link" size="small" onClick={() => openEditor(record)}>编辑</Button><Popconfirm title="确认归档删除这条知识？" onConfirm={() => remove(record.id)}><Button type="link" danger size="small">删除</Button></Popconfirm></Space> },
          ]}
        />
      </Card>
      <Modal title={editing ? `编辑 ${editing.knowledgeNo}` : '登记知识'} open={modalOpen} onCancel={() => setModalOpen(false)} onOk={submit} confirmLoading={submitting} width={720} destroyOnHidden>
        <Form form={form} layout="vertical">
          <Space align="start" style={{ width: '100%' }} size={16}>
            <Form.Item name="knowledgeNo" label="知识编号" rules={[{ required: true, pattern: /^[A-Za-z0-9_.-]{2,64}$/, message: '2～64 位字母数字或 _.-' }]} style={{ width: 250 }}>
              <Input disabled={Boolean(editing)} placeholder="KB-SOP-001" />
            </Form.Item>
            <Form.Item name="knowledgeType" label="类型" rules={[{ required: true }]} style={{ width: 180 }}>
              <Select options={Object.entries(typeLabels).map(([value, label]) => ({ value, label }))} />
            </Form.Item>
            <Form.Item name="status" label="状态" rules={[{ required: true }]} style={{ width: 150 }}>
              <Select options={Object.entries(statusLabels).map(([value, label]) => ({ value, label }))} />
            </Form.Item>
          </Space>
          <Form.Item name="title" label="标题" rules={[{ required: true, max: 255 }]}><Input /></Form.Item>
          <Space align="start" style={{ width: '100%' }} size={16}>
            <Form.Item name="sceneCode" label="适用场景" style={{ width: 220 }}><Input allowClear placeholder="如 S-01；通用知识留空" /></Form.Item>
            <Form.Item name="assetId" label="关联资产" style={{ width: 220 }}><Input allowClear placeholder="可选" /></Form.Item>
            <Form.Item name="source" label="来源" rules={[{ required: true }]} style={{ width: 180 }}><Select options={[{ value: 'manual', label: '人工录入' }, { value: 'import', label: '导入' }, { value: 'ticket', label: '工单' }, { value: 'ai', label: 'AI 辅助' }]} /></Form.Item>
          </Space>
          <Form.Item name="keyword" label="检索关键词"><Input placeholder="逗号分隔" /></Form.Item>
          <Form.Item name="content" label="知识正文" rules={[{ required: true }]}><Input.TextArea rows={8} placeholder="SOP 步骤、案例经过或故障树内容" /></Form.Item>
        </Form>
      </Modal>
    </PageContainer>
  );
};

const TypographyText: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div style={{ fontSize: 12, color: 'rgba(0,0,0,0.45)', marginTop: 4 }}>{children}</div>
);

export default KnowledgePage;
