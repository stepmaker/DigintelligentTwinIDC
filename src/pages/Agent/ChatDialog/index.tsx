/**
 * AI 智能体 · 用户交互控制台
 *
 * Tabs:
 *   - 智能对话：发起新对话、会话列表、续聊、重跑、删除
 *   - 模型管理：CRUD + 激活主模型
 *   - 提示词库：CRUD + 快捷模板 + tag 过滤
 *   - 技能开关：启用/禁用 + 新增技能
 */
import { PageContainer } from '@ant-design/pro-components';
import {
  Avatar,
  Button,
  Card,
  Form,
  Input,
  List,
  Modal,
  Segmented,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import {
  activateAgentModel,
  chatAgent,
  createAgentModel,
  createAgentPrompt,
  deleteAgentModel,
  deleteAgentPrompt,
  deleteChatSession,
  getAgentModels,
  getAgentPrompts,
  getAgentSkills,
  getChatHistory,
  getChatSession,
  rerunChatSession,
  toggleAgentSkill,
  updateAgentModel,
  updateAgentPrompt,
  type AgentModel,
  type AgentPrompt,
  type AgentSkill,
  type ChatMessage,
  type ChatSession,
} from '@/services/agent';

const QUICK_PROMPTS: { label: string; text: string }[] = [
  { label: '告警摘要', text: '请帮我摘要当前未收敛告警，影响面和建议分别是什么？' },
  { label: 'RCA 解释', text: '事件 EVT-2026121201 请做 RCA 解释，列出 Top-3 候选、排除项与证据来源。' },
  { label: '准入裁决', text: '主机房 1 号交换机 flap 事件，建议处置？请给出预案和 mode（suggest/confirm）。' },
  { label: '工单草稿', text: '基于当前事件生成 ops_case 草稿，包含 3 条证据引用和回滚方案。' },
];

export default function ChatDialog() {
  // ---------- 对话状态 ----------
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [loadingSess, setLoadingSess] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [activeId, setActiveId] = useState<number | null>(null);
  const [active, setActive] = useState<ChatSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMsg, setLoadingMsg] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [delTarget, setDelTarget] = useState<ChatSession | null>(null);
  const suppressAutoRef = useRef(false);

  const loadSessions = async () => {
    setLoadingSess(true);
    try {
      const r = await getChatHistory({ keyword, page: 1, size: 50 }).catch(() => null);
      setSessions(r?.list || []);
    } finally {
      setLoadingSess(false);
    }
  };
  const loadSession = async (id: number) => {
    setLoadingMsg(true);
    try {
      const r = await getChatSession(id).catch(() => null);
      setActive(r?.session || null);
      setMessages(r?.messages || []);
      setActiveId(id);
    } finally {
      setLoadingMsg(false);
    }
  };

  useEffect(() => { loadSessions(); }, [keyword]);
  useEffect(() => {
    if (suppressAutoRef.current) { suppressAutoRef.current = false; return; }
    if (!activeId && sessions.length > 0) loadSession(sessions[0].id);
  }, [sessions, activeId]);

  const handleSend = async (text?: string) => {
    const q = (text ?? input).trim();
    if (!q || sending) return;
    setSending(true);
    const optimisticUser: ChatMessage = { role: 'user', content: q };
    setMessages((prev) => [...prev, optimisticUser]);
    try {
      const res = await chatAgent({ question: q, sessionId: activeId ?? undefined });
      if (!activeId || activeId !== res.sessionId) {
        setActiveId(res.sessionId);
        await loadSessions();
      }
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: res.reply, degraded: res.degraded, latency_ms: res.latencyMs },
      ]);
      setInput('');
    } catch (e) {
      message.error((e as Error).message || '发送失败');
      setMessages((prev) => prev.slice(0, -1));
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); handleSend(); }
  };

  const handleNew = () => {
    suppressAutoRef.current = true;
    setActiveId(null); setActive(null); setMessages([]); setInput('');
    message.info('已清空，开始新对话');
  };

  const handleRerun = async (): Promise<void> => {
    if (!activeId) { message.warning('请先选择一个会话'); return; }
    try {
      const res = await rerunChatSession(activeId);
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: res.reply, degraded: res.degraded, latency_ms: res.latencyMs },
      ]);
      message.success('已重跑最近一轮');
    } catch (e) { message.error((e as Error).message || '重跑失败'); }
  };

  const handleConfirmDelete = async () => {
    if (!delTarget) return;
    try {
      await deleteChatSession(delTarget.id);
      message.success('会话已删除');
      if (activeId === delTarget.id) { setActiveId(null); setActive(null); setMessages([]); }
      await loadSessions();
    } catch (e) { message.error((e as Error).message || '删除失败'); }
    finally { setDelTarget(null); }
  };

  // ---------- 对话主布局 ----------
  const chatPane = (
    <div style={{ display: 'flex', gap: 16, height: 'calc(100vh - 260px)' }}>
      {/* 左：历史会话 */}
      <Card size="small" title="历史会话" style={{ width: 260, flexShrink: 0 }} bodyStyle={{ padding: 8, overflow: 'auto' }}>
        <Input.Search
          size="small" placeholder="搜索会话标题" allowClear
          onSearch={(v) => setKeyword(v)}
          onChange={(e) => !e.target.value && setKeyword('')}
          style={{ marginBottom: 8 }}
        />
        <Spin spinning={loadingSess}>
          {sessions.length === 0 ? (
            <div style={{ textAlign: 'center', color: 'rgba(0,0,0,0.45)', padding: 24 }}>
              暂无会话
            </div>
          ) : (
            <List
              size="small"
              dataSource={sessions}
              renderItem={(s) => (
                <List.Item
                  style={{
                    cursor: 'pointer',
                    background: activeId === s.id ? 'rgba(24,144,255,0.08)' : 'transparent',
                    borderRadius: 6, padding: '6px 8px',
                  }}
                  onClick={() => loadSession(s.id)}
                >
                  <div style={{ width: '100%' }}>
                    <Typography.Text ellipsis style={{ width: '100%', display: 'block' }}>{s.title || '(无标题)'}</Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 11 }}>{s.create_time || ''}</Typography.Text>
                  </div>
                </List.Item>
              )}
            />
          )}
        </Spin>
      </Card>

      {/* 右：消息 + 输入 */}
      <Card size="small" style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }} bodyStyle={{ flex: 1, display: 'flex', flexDirection: 'column', padding: 0 }}>
        <div style={{ flex: 1, overflow: 'auto', padding: 16, background: '#fafafa', minHeight: 200 }}>
          <Spin spinning={loadingMsg}>
            {messages.length === 0 ? (
              <div style={{ textAlign: 'center', paddingTop: 40 }}>
                <div style={{ color: 'rgba(0,0,0,0.45)', marginBottom: 12 }}>输入问题开启对话</div>
                <div>
                  {QUICK_PROMPTS.map((p) => (
                    <Button key={p.label} size="small" style={{ margin: 4 }} onClick={() => handleSend(p.text)}>{p.label}</Button>
                  ))}
                </div>
              </div>
            ) : (
              <Space direction="vertical" style={{ width: '100%' }} size={16}>
                {messages.map((m, idx) => <MessageBubble key={idx} msg={m} />)}
                {sending && <div style={{ textAlign: 'left', color: 'rgba(0,0,0,0.45)' }}>...思考中</div>}
              </Space>
            )}
          </Spin>
        </div>
        <div style={{ borderTop: '1px solid #f0f0f0', padding: 12, background: '#fff' }}>
          <Input.TextArea
            rows={3} value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown} disabled={sending} style={{ resize: 'none' }}
            placeholder="输入问题。Enter 发送，Shift+Enter 换行。"
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
            <Space>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>快捷：</Typography.Text>
              {QUICK_PROMPTS.map((p) => (
                <Button key={p.label} size="small" type="link" style={{ padding: 0 }} onClick={() => setInput(p.text)}>{p.label}</Button>
              ))}
            </Space>
            <Button type="primary" loading={sending} disabled={!input.trim()} onClick={() => handleSend()}>发送</Button>
          </div>
        </div>
      </Card>
    </div>
  );

  return (
    <PageContainer
      header={{
        title: 'AI 智能体 · 用户交互控制台',
        subTitle: '对话、模型、提示词、技能的一站式增删改查',
        extra: (
          <Space>
            <Button onClick={handleNew}>+ 新对话</Button>
            {activeId && (
              <>
                <Button onClick={handleRerun} disabled={messages.length === 0}>↻ 重跑最近一轮</Button>
                <Button danger onClick={() => setDelTarget(active)} disabled={!activeId}>🗑 删除会话</Button>
              </>
            )}
          </Space>
        ),
      }}
    >
      <Tabs
        type="card"
        items={[
          { key: 'chat', label: '💬 智能对话', children: chatPane },
          { key: 'models', label: '🧠 模型管理', children: <ModelManager /> },
          { key: 'prompts', label: '📝 提示词库', children: <PromptManager /> },
          { key: 'skills', label: '⚙️ 技能与数据', children: <SkillManager /> },
        ]}
      />

      <Modal
        open={Boolean(delTarget)} title="确认删除会话？"
        onCancel={() => setDelTarget(null)} onOk={handleConfirmDelete}
      >
        <Typography.Text>将删除会话 <Tag>{delTarget?.title}</Tag> 及其全部消息记录。此操作不可恢复。</Typography.Text>
      </Modal>
    </PageContainer>
  );
}

// ==================== 消息气泡 ====================
function MessageBubble({ msg }: { msg: ChatMessage }) {
  const isUser = msg.role === 'user';
  return (
    <div style={{ display: 'flex', gap: 10, flexDirection: isUser ? 'row-reverse' : 'row' }}>
      <Avatar style={{ background: isUser ? '#1677ff' : '#13c2c2' }} size="small">{isUser ? '我' : 'AI'}</Avatar>
      <div
        style={{
          maxWidth: '70%',
          background: isUser ? '#e6f4ff' : '#fff',
          border: '1px solid #f0f0f0',
          borderRadius: 10, padding: '8px 12px',
          whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        }}
      >
        {msg.content}
        {!isUser && (msg.degraded || msg.latency_ms != null) && (
          <div style={{ marginTop: 4, fontSize: 11 }}>
            {msg.degraded && <Tag color="warning" style={{ marginRight: 4 }}>降级</Tag>}
            {msg.latency_ms != null && <Typography.Text type="secondary">· {msg.latency_ms}ms</Typography.Text>}
          </div>
        )}
      </div>
    </div>
  );
}

// ==================== 模型管理 ====================
export function ModelManager() {
  const [list, setList] = useState<AgentModel[]>([]);
  const [loading, setLoading] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<AgentModel | null>(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const r = await getAgentModels();
      setList(r?.list || []);
    } catch (e) { message.error('加载模型失败: ' + (e as Error).message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const openCreate = () => {
    setEditing(null); form.resetFields();
    // 默认值避免 validateFields 全空
    form.setFieldsValue({ provider: 'local', tier: 'main', model_type: 'chat', enabled: true });
    setEditOpen(true);
  };
  const openEdit = (m: AgentModel) => {
    setEditing(m);
    form.setFieldsValue({
      name: m.name, displayName: m.displayName,
      provider: m.provider, tier: m.tier, model_type: m.model_type,
      note: m.note, enabled: m.enabled,
    });
    setEditOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const values = await form.validateFields();
      if (editing) {
        await updateAgentModel(editing.id, values);
        message.success('更新成功');
      } else {
        await createAgentModel(values);
        message.success('新增成功');
      }
      setEditOpen(false);
      await load();
    } catch (e) {
      const msg = (e as any)?.errorFields ? '请检查表单填写' : ((e as Error).message || '保存失败');
      message.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (m: AgentModel) => {
    Modal.confirm({
      title: '删除模型？', content: `将删除 ${m.displayName || m.name}（${m.provider}）`,
      okButtonProps: { danger: true },
      onOk: async () => { await deleteAgentModel(m.id); message.success('已删除'); await load(); },
    });
  };

  const handleActivate = async (m: AgentModel) => {
    await activateAgentModel(m.id);
    message.success(`已激活 ${m.displayName || m.name}`);
    await load();
  };

  const tierColor: Record<string, string> = { main: 'blue', light: 'gold', embed: 'cyan', rules: 'purple' };

  return (
    <Card size="small">
      <Space style={{ marginBottom: 12 }}>
        <Button type="primary" onClick={openCreate}>+ 新增模型</Button>
        <Button onClick={load}>↻ 刷新</Button>
        <Typography.Text type="secondary">共 {list.length} 个模型</Typography.Text>
      </Space>
      <Table<AgentModel>
        rowKey="id" size="small" loading={loading} pagination={false} dataSource={list}
        columns={[
          { title: '名称', dataIndex: 'name', width: 160 },
          { title: '展示名', dataIndex: 'displayName', width: 160 },
          { title: '厂商', dataIndex: 'provider', width: 120 },
          { title: '分层', dataIndex: 'tier', width: 90, render: (v) => <Tag color={tierColor[v] ?? 'default'}>{v}</Tag> },
          { title: '类型', dataIndex: 'model_type', width: 100 },
          { title: '时延(ms)', dataIndex: 'latency_ms', width: 90 },
          { title: '主模型', width: 90, render: (_, r) => r.isActive ? <Tag color="green">主</Tag> : null },
          { title: '启用', width: 80, render: (_, r) => <Switch size="small" checked={!!r.enabled} disabled /> },
          { title: '备注', dataIndex: 'note', ellipsis: true },
          {
            title: '操作', width: 220, fixed: 'right',
            render: (_, r) => (
              <Space>
                {!r.isActive && <Button size="small" onClick={() => handleActivate(r)}>激活</Button>}
                <Button size="small" onClick={() => openEdit(r)}>编辑</Button>
                <Button size="small" danger onClick={() => handleDelete(r)}>删除</Button>
              </Space>
            ),
          },
        ]}
      />
      <Modal
        open={editOpen}
        title={editing ? '编辑模型' : '新增模型'}
        onCancel={() => { if (!saving) setEditOpen(false); }}
        okText={editing ? '保存' : '新增'}
        confirmLoading={saving}
        onOk={handleSave}
        destroyOnClose
        maskClosable={!saving}
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="name" label="名称" rules={[{ required: true, message: '名称必填' }]}>
            <Input placeholder="glm-4" />
          </Form.Item>
          <Form.Item name="displayName" label="展示名">
            <Input placeholder="GLM-4 主模型" />
          </Form.Item>
          <Form.Item name="provider" label="厂商" rules={[{ required: true, message: '厂商必填' }]}>
            <Segmented block options={['zhipu', 'aliyun', 'deepseek', 'openai', 'local', 'builtin']} />
          </Form.Item>
          <Form.Item name="tier" label="分层">
            <Segmented block options={['main', 'light', 'embed', 'rules']} />
          </Form.Item>
          <Form.Item name="model_type" label="类型">
            <Segmented block options={['chat', 'embedding', 'fallback']} />
          </Form.Item>
          <Form.Item name="note" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

// ==================== 提示词库 ====================
function PromptManager() {
  const [list, setList] = useState<AgentPrompt[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [tag, setTag] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<AgentPrompt | null>(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const r = await getAgentPrompts({ keyword, tag, page: 1, size: 100 });
      setList(r?.list || []);
    } catch (e) { message.error('加载提示词失败: ' + (e as Error).message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, [keyword, tag]);

  const openCreate = () => {
    setEditing(null); form.resetFields();
    form.setFieldsValue({ tag: '常用', enabled: true });
    setEditOpen(true);
  };
  const openEdit = (p: AgentPrompt) => {
    setEditing(p);
    form.setFieldsValue({ title: p.title, tag: p.tag, content: p.content, enabled: p.enabled });
    setEditOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const values = await form.validateFields();
      if (editing) { await updateAgentPrompt(editing.id, values); message.success('更新成功'); }
      else { await createAgentPrompt(values); message.success('新增成功'); }
      setEditOpen(false);
      await load();
    } catch (e) {
      const msg = (e as any)?.errorFields ? '请检查表单填写' : ((e as Error).message || '保存失败');
      message.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (p: AgentPrompt) => {
    Modal.confirm({
      title: '删除提示词？', content: `将删除 "${p.title}"`, okButtonProps: { danger: true },
      onOk: async () => { await deleteAgentPrompt(p.id); message.success('已删除'); await load(); },
    });
  };

  return (
    <Card size="small">
      <Space style={{ marginBottom: 12 }} wrap>
        <Button type="primary" onClick={openCreate}>+ 新增提示词</Button>
        <Input.Search
          size="small" placeholder="搜索标题" style={{ width: 200 }} allowClear
          onSearch={(v) => { setKeyword(v); }}
        />
        <Segmented
          size="small"
          options={[
            { label: '全部', value: '' },
            { label: '常用', value: '常用' },
            { label: '诊断', value: '诊断' },
            { label: '处置', value: '处置' },
            { label: '报告', value: '报告' },
          ]}
          onChange={(v) => setTag(v as string)}
        />
        <Button size="small" onClick={load}>↻ 刷新</Button>
        <Typography.Text type="secondary">共 {list.length} 条</Typography.Text>
      </Space>
      <Table<AgentPrompt>
        rowKey="id" size="small" loading={loading} pagination={{ pageSize: 15 }} dataSource={list}
        columns={[
          { title: 'ID', dataIndex: 'id', width: 60 },
          { title: '标题', dataIndex: 'title', width: 180 },
          { title: '标签', dataIndex: 'tag', width: 90, render: (v) => v ? <Tag>{v}</Tag> : null },
          { title: '模板内容', dataIndex: 'content', ellipsis: true },
          { title: '启用', width: 70, render: (_, r) => r.enabled === false ? <Tag color="default">停用</Tag> : <Tag color="green">启用</Tag> },
          { title: '使用次数', dataIndex: 'use_count', width: 90 },
          {
            title: '操作', width: 160, fixed: 'right',
            render: (_, r) => (
              <Space>
                <Button size="small" onClick={() => openEdit(r)}>编辑</Button>
                <Button size="small" danger onClick={() => handleDelete(r)}>删除</Button>
              </Space>
            ),
          },
        ]}
      />
      <Modal
        open={editOpen} title={editing ? '编辑提示词' : '新增提示词'}
        onCancel={() => { if (!saving) setEditOpen(false); }}
        okText={editing ? '保存' : '新增'} confirmLoading={saving}
        onOk={handleSave} destroyOnClose width={640}
        maskClosable={!saving}
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="title" label="标题" rules={[{ required: true, message: '标题必填' }]}>
            <Input placeholder="告警快速摘要" />
          </Form.Item>
          <Form.Item name="tag" label="标签">
            <Segmented block options={['常用', '诊断', '处置', '报告']} />
          </Form.Item>
          <Form.Item name="content" label="模板（支持 {{变量}}）" rules={[{ required: true, message: '内容必填' }]}>
            <Input.TextArea rows={5} placeholder="请用自然语言总结以下告警簇：&#10;告警：{{alert}}&#10;影响面：{{impact}}&#10;建议：" />
          </Form.Item>
          <Form.Item name="enabled" label="启用" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

// ==================== 技能开关 ====================
function SkillManager() {
  const [list, setList] = useState<AgentSkill[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const r = await getAgentSkills();
      setList(r?.list || []);
    } catch (e) { message.error('加载技能失败: ' + (e as Error).message); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const handleToggle = async (code: string, enabled: boolean) => {
    await toggleAgentSkill(code, enabled);
    message.success(`${enabled ? '已启用' : '已禁用'} ${code}`);
    await load();
  };

  const riskColor: Record<number, string> = { 1: 'green', 2: 'gold', 3: 'red' };

  return (
    <Card size="small">
      <Space style={{ marginBottom: 12 }}>
        <Button onClick={load}>↻ 刷新</Button>
        <Typography.Text type="secondary">共 {list.length} 个技能 · 实时开关生效</Typography.Text>
      </Space>
      <Table<AgentSkill>
        rowKey="code" size="small" loading={loading} pagination={false} dataSource={list}
        columns={[
          { title: '编号', dataIndex: 'code', width: 220 },
          { title: '名称', dataIndex: 'name', width: 160 },
          { title: '风险等级', dataIndex: 'risk_level', width: 100, render: (v) => v ? <Tag color={riskColor[v] ?? 'default'}>R{v}</Tag> : null },
          { title: '说明', dataIndex: 'note', ellipsis: true },
          {
            title: '启用', width: 100, fixed: 'right',
            render: (_, r) => <Switch checked={r.enabled} onChange={(v) => handleToggle(r.code, v)} />,
          },
        ]}
      />
    </Card>
  );
}
