/**
 * AI 智能体 · 实训管理 Admin 控制台
 *
 * ChatDialog 风格 Tabs：
 *   📝 题库    — CRUD + 审核 + 批量导入 JSON + 导出下载
 *   🎬 情景    — CRUD + 关联题库统计 + runbook 真实文件上传/下载/删除
 *   📚 课程    — CRUD + 难度 + 通过分数
 *
 * 后端：server/agent/index.js / server/agent/skills/training.js
 */
import { PageContainer } from '@ant-design/pro-components';
import {
  Alert, Button, Card, Col, Divider, Form, Input, InputNumber, Modal, Popconfirm,
  Row, Segmented, Select, Space, Table, Tabs, Tag, Upload, message,
} from 'antd';
import type { UploadProps } from 'antd';
import { InboxOutlined, PlusOutlined } from '@ant-design/icons';
import { useEffect, useMemo, useState } from 'react';
import {
  createTrainCourse, createTrainScenario, createTrainQuestion,
  deleteTrainCourse, deleteTrainScenario, deleteTrainQuestion,
  getTrainCourses, getTrainScenarios, getTrainQuestions,
  importTrainQuestions, updateTrainCourse, updateTrainScenario, updateTrainQuestion,
  reviewTrainQuestion,
  getTrainQuestionsExportUrl,
  listRunbooks, uploadRunbook, deleteRunbook, getRunbookDownloadUrl,
  type Runbook, type TrainCourse, type TrainScenario, type TrainQuestion,
} from '@/services/agent';

const DIFF_LABEL: Record<number, string> = { 1: '入门', 2: '基础', 3: '中级', 4: '进阶', 5: '专家' };
const STATUS_COLOR: Record<string, string> = { draft: 'default', pending: 'gold', published: 'green', rejected: 'red' };
const STATUS_LABEL: Record<string, string> = { draft: '草稿', pending: '待审', published: '已发布', rejected: '已拒绝' };

type OpenType = null | 'create' | 'edit';

export default function AgentTrainingAdmin() {
  const [courses, setCourses] = useState<TrainCourse[]>([]);
  const [scenarios, setScenarios] = useState<TrainScenario[]>([]);
  const [questions, setQuestions] = useState<TrainQuestion[]>([]);
  const [runbooks, setRunbooks] = useState<Runbook[]>([]);
  const [loading, setLoading] = useState(false);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [c, s, q] = await Promise.all([
        getTrainCourses(),
        getTrainScenarios(),
        getTrainQuestions(),
      ]);
      setCourses(c || []);
      setScenarios(s || []);
      setQuestions(q || []);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { loadAll(); }, []);

  // ------------------ 课程 ------------------
  const [courseOpen, setCourseOpen] = useState<OpenType>(null);
  const [courseId, setCourseId] = useState<number | null>(null);
  const [courseForm] = Form.useForm();
  const openCourseCreate = () => { setCourseId(null); courseForm.resetFields(); setCourseOpen('create'); };
  const openCourseEdit = (r: TrainCourse) => { setCourseId(r.id); courseForm.setFieldsValue(r); setCourseOpen('edit'); };
  const submitCourse = async () => {
    const v = await courseForm.validateFields();
    if (courseOpen === 'create') await createTrainCourse(v);
    else if (courseOpen === 'edit' && courseId != null) await updateTrainCourse(courseId, v);
    message.success(courseOpen === 'create' ? '课程已创建' : '课程已更新');
    setCourseOpen(null); await loadAll();
  };
  const removeCourse = async (id: number) => { await deleteTrainCourse(id); message.success('已删除'); await loadAll(); };

  // ------------------ 情景 ------------------
  const [scenarioOpen, setScenarioOpen] = useState<OpenType>(null);
  const [scenarioId, setScenarioId] = useState<number | null>(null);
  const [scenarioForm] = Form.useForm();
  const openScenarioCreate = () => { setScenarioId(null); scenarioForm.resetFields(); setScenarioOpen('create'); };
  const openScenarioEdit = (r: TrainScenario) => { setScenarioId(r.id); scenarioForm.setFieldsValue(r); setScenarioOpen('edit'); };
  const submitScenario = async () => {
    const v = await scenarioForm.validateFields();
    if (scenarioOpen === 'create') await createTrainScenario(v);
    else if (scenarioOpen === 'edit' && scenarioId != null) await updateTrainScenario(scenarioId, v);
    message.success(scenarioOpen === 'create' ? '情景已创建' : '情景已更新');
    setScenarioOpen(null); await loadAll();
  };
  const removeScenario = async (id: number) => { await deleteTrainScenario(id); message.success('已删除'); await loadAll(); };

  // runbook（真实文件上传/下载/删除）
  const refreshRunbooks = async () => {
    const list = await listRunbooks();
    setRunbooks(list || []);
  };
  useEffect(() => { refreshRunbooks(); }, []);
  const runbookUploadProps: UploadProps = {
    multiple: false,
    accept: '.pdf,.docx,.md,.txt,.json,.yaml,.yml',
    beforeUpload: async (file) => {
      const base64 = await new Promise<string>((res, rej) => {
        const reader = new FileReader();
        reader.onload = () => res(reader.result as string);
        reader.onerror = rej;
        reader.readAsDataURL(file);
      });
      try {
        await uploadRunbook({
          fileName: file.name, base64,
          title: file.name.replace(/\.[^.]+$/, ''),
          desc: 'uploaded from Admin UI',
        });
        message.success(`${file.name} 已上传`);
        refreshRunbooks();
      } catch (e) {
        message.error((e as Error).message || '上传失败');
      }
      return false; // 阻止 antd 的自动上传
    },
  };
  const removeRunbook = async (id: number) => { await deleteRunbook(id); message.success('已删除'); refreshRunbooks(); };

  // ------------------ 题库 ------------------
  const [qOpen, setQOpen] = useState<OpenType>(null);
  const [qId, setQId] = useState<number | null>(null);
  const [qForm] = Form.useForm();
  const openQCreate = () => { setQId(null); qForm.resetFields(); setQOpen('create'); };
  const openQEdit = (r: TrainQuestion) => { setQId(r.id); qForm.setFieldsValue(r); setQOpen('edit'); };
  const submitQ = async () => {
    const v = await qForm.validateFields();
    if (qOpen === 'create') await createTrainQuestion({ ...v, created_by: 'admin' });
    else if (qOpen === 'edit' && qId != null) await updateTrainQuestion(qId, v);
    message.success(qOpen === 'create' ? '题目已创建（草稿）' : '题目已更新');
    setQOpen(null); await loadAll();
  };
  const removeQ = async (id: number) => { await deleteTrainQuestion(id); message.success('已删除'); await loadAll(); };
  const handleReview = async (id: number, action: 'approve' | 'reject' | 'submit') => {
    await reviewTrainQuestion(id, action);
    message.success({ approve: '已发布', reject: '已拒绝', submit: '已提交审核' }[action] + '成功');
    await loadAll();
  };

  // JSON 批量导入
  const importProps: UploadProps = {
    multiple: false, accept: '.json',
    beforeUpload: async (file) => {
      const text = await file.text();
      try {
        const arr = JSON.parse(text);
        const r = await importTrainQuestions(arr);
        message.success(`导入完成：成功 ${r.imported}，失败 ${r.failed}`);
        await loadAll();
      } catch (e) {
        message.error(`解析失败：${(e as Error).message}`);
      }
      return false;
    },
  };
  const exportQuestions = () => {
    window.open(getTrainQuestionsExportUrl(), '_blank');
  };

  const questionCountByScenario = useMemo(() => {
    const map = new Map<number, number>();
    for (const q of questions) if (q.scenario_id != null) map.set(q.scenario_id, (map.get(q.scenario_id) || 0) + 1);
    return map;
  }, [questions]);

  // ============== 渲染 ==============
  return (
    <PageContainer
      header={{ title: '实训题库与情景管理', subTitle: '课程 / 情景 / 题库增删改查 + 运维手册真实文件上传下载' }}
      loading={loading}
    >
      <Alert
        showIcon type="info" style={{ marginBottom: 16 }}
        message="数据直接落 MySQL：agent_train_course / scenario / question / runbook 四张表；真实文件存 /uploads/runbooks（运维手册附件）。"
      />

      <Tabs
        defaultActiveKey="questions"
        items={[
          // ============ Tab 题库 ============
          {
            key: 'questions',
            label: '📝 题库',
            children: (
              <Card
                title="题库管理"
                extra={
                  <Space>
                    <Upload {...importProps}><Button>📥 导入 JSON</Button></Upload>
                    <Button onClick={exportQuestions}>📤 导出下载（带答案）</Button>
                    <Button type="primary" icon={<PlusOutlined />} onClick={openQCreate}>新建题目</Button>
                  </Space>
                }
              >
                <Table<TrainQuestion>
                  rowKey="id" size="small" scroll={{ x: 1000 }}
                  columns={[
                    { title: 'ID', dataIndex: 'id', width: 60 },
                    { title: '编号', dataIndex: 'question_code', width: 120 },
                    { title: '情景', dataIndex: 'scenario_id', width: 100,
                      render: (v) => scenarios.find(s => s.id === v)?.title ?? `#${v}` },
                    { title: '题型', dataIndex: 'question_type', width: 90,
                      render: (v) => ({ mcq: '单选', multi: '多选', text: '问答' }[v as string] || v) },
                    { title: '题目', dataIndex: 'title', ellipsis: true },
                    { title: '分值', dataIndex: 'point_value', width: 80 },
                    { title: '难度', dataIndex: 'difficulty', width: 80,
                      render: (v: number) => DIFF_LABEL[v] ?? v },
                    { title: '状态', dataIndex: 'status', width: 90,
                      render: (v: string) => <Tag color={STATUS_COLOR[v]}>{STATUS_LABEL[v] ?? v}</Tag> },
                    { title: '操作', width: 230, fixed: 'right',
                      render: (_, r) => (
                        <Space size={4}>
                          {r.status === 'draft' && <Button size="small" onClick={() => handleReview(r.id, 'submit')}>提交</Button>}
                          {r.status === 'pending' && <>
                            <Button size="small" type="primary" onClick={() => handleReview(r.id, 'approve')}>发布</Button>
                            <Button size="small" danger onClick={() => handleReview(r.id, 'reject')}>拒绝</Button>
                          </>}
                          <Button size="small" onClick={() => openQEdit(r)}>编辑</Button>
                          <Popconfirm title="删除题目？" onConfirm={() => removeQ(r.id)}>
                            <Button size="small" danger>删除</Button>
                          </Popconfirm>
                        </Space>
                      ) },
                  ]}
                  dataSource={questions}
                  pagination={{ pageSize: 15 }}
                />
              </Card>
            ),
          },

          // ============ Tab 情景 ============
          {
            key: 'scenarios',
            label: '🎬 情景',
            children: (
              <Row gutter={16}>
                <Col span={14}>
                  <Card
                    title="情景列表"
                    extra={<Button type="primary" icon={<PlusOutlined />} onClick={openScenarioCreate}>新建情景</Button>}
                  >
                    <Table<TrainScenario>
                      rowKey="id" size="small" scroll={{ x: 800 }}
                      columns={[
                        { title: 'ID', dataIndex: 'id', width: 60 },
                        { title: '编号', dataIndex: 'scenario_code', width: 100 },
                        { title: '课程', dataIndex: 'course_id', width: 110,
                          render: (v) => courses.find(c => c.id === v)?.title ?? `#${v}` },
                        { title: '情景', dataIndex: 'title' },
                        { title: '总分', dataIndex: 'points_total', width: 80 },
                        { title: '题数', width: 80,
                          render: (_, r) => questionCountByScenario.get(r.id) ?? 0 },
                        { title: '状态', dataIndex: 'status', width: 90,
                          render: (v: string) => <Tag color={STATUS_COLOR[v]}>{STATUS_LABEL[v] ?? v}</Tag> },
                        { title: '操作', width: 160, fixed: 'right',
                          render: (_, r) => (
                            <Space size={4}>
                              <Button size="small" onClick={() => openScenarioEdit(r)}>编辑</Button>
                              <Popconfirm title="删除情景？" onConfirm={() => removeScenario(r.id)}>
                                <Button size="small" danger>删除</Button>
                              </Popconfirm>
                            </Space>
                          ) },
                      ]}
                      dataSource={scenarios}
                      pagination={{ pageSize: 10 }}
                    />
                  </Card>
                </Col>
                <Col span={10}>
                  <Card title="Runbook · 真实文件" extra={
                    <Upload {...runbookUploadProps}>
                      <Button icon={<InboxOutlined />}>上传文件</Button>
                    </Upload>
                  }>
                    <Alert type="info" showIcon style={{ marginBottom: 12 }}
                      message="支持 PDF / Word / Markdown / 配置文件，base64 传输后端落盘 + MySQL 元数据" />
                    {runbooks.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: 24, color: '#999' }}>暂无运维手册</div>
                    ) : (
                      <Table<Runbook>
                        rowKey="id" size="small" pagination={false}
                        columns={[
                          { title: '文件', dataIndex: 'file_name', ellipsis: true },
                          { title: '大小', dataIndex: 'file_size', width: 80,
                            render: (v: number) => v < 1024 ? `${v} B` : v < 1024 * 1024 ? `${(v/1024).toFixed(1)} KB` : `${(v/1024/1024).toFixed(2)} MB` },
                          { title: '操作', width: 130,
                            render: (_, r) => (
                              <Space size={4}>
                                <Button size="small" onClick={() => window.open(getRunbookDownloadUrl(r.stored_name), '_blank')}>下载</Button>
                                <Popconfirm title="删除文件？" onConfirm={() => removeRunbook(r.id)}>
                                  <Button size="small" danger>删</Button>
                                </Popconfirm>
                              </Space>
                            ) },
                        ]}
                        dataSource={runbooks}
                      />
                    )}
                  </Card>
                </Col>
              </Row>
            ),
          },

          // ============ Tab 课程 ============
          {
            key: 'courses',
            label: '📚 课程',
            children: (
              <Card
                title="课程列表"
                extra={<Button type="primary" icon={<PlusOutlined />} onClick={openCourseCreate}>新建课程</Button>}
              >
                <Table<TrainCourse>
                  rowKey="id" size="small" scroll={{ x: 800 }}
                  columns={[
                    { title: 'ID', dataIndex: 'id', width: 60 },
                    { title: '编号', dataIndex: 'course_code', width: 100 },
                    { title: '课程', dataIndex: 'title' },
                    { title: '难度', dataIndex: 'difficulty', width: 80,
                      render: (v: number) => DIFF_LABEL[v] ?? v },
                    { title: '及格', dataIndex: 'pass_score', width: 70 },
                    { title: '情景数', dataIndex: 'scenario_count', width: 80 },
                    { title: '状态', dataIndex: 'status', width: 90,
                      render: (v: string) => <Tag color={STATUS_COLOR[v]}>{STATUS_LABEL[v] ?? v}</Tag> },
                    { title: '操作', width: 160, fixed: 'right',
                      render: (_, r) => (
                        <Space size={4}>
                          <Button size="small" onClick={() => openCourseEdit(r)}>编辑</Button>
                          <Popconfirm title="删除课程？关联情景和题库不会被删除。" onConfirm={() => removeCourse(r.id)}>
                            <Button size="small" danger>删除</Button>
                          </Popconfirm>
                        </Space>
                      ) },
                  ]}
                  dataSource={courses}
                  pagination={{ pageSize: 10 }}
                />
              </Card>
            ),
          },
        ]}
      />

      {/* ======== 三个 CRUD Modal ======== */}
      {/* 课程 */}
      <Modal
        title={courseOpen === 'create' ? '新建课程' : '编辑课程'}
        open={!!courseOpen}
        onCancel={() => setCourseOpen(null)}
        onOk={submitCourse}
        destroyOnClose
        width={520}
      >
        <Form form={courseForm} layout="vertical" preserve={false}>
          <Form.Item name="title" label="课程名" rules={[{ required: true, message: '必填' }]}>
            <Input placeholder="如：ITSS 运维基础" />
          </Form.Item>
          <Form.Item name="description" label="描述"><Input.TextArea rows={3} /></Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="difficulty" label="难度" initialValue={3}>
                <Segmented block options={[1, 2, 3, 4, 5].map(n => ({ label: DIFF_LABEL[n], value: n }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="pass_score" label="及格分" initialValue={60}>
                <InputNumber min={0} max={100} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* 情景 */}
      <Modal
        title={scenarioOpen === 'create' ? '新建情景' : '编辑情景'}
        open={!!scenarioOpen}
        onCancel={() => setScenarioOpen(null)}
        onOk={submitScenario}
        destroyOnClose width={560}
      >
        <Form form={scenarioForm} layout="vertical" preserve={false}>
          <Form.Item name="course_id" label="归属课程">
            <Select allowClear placeholder="不选默认挂到第一条">
              {courses.map(c => <Select.Option key={c.id} value={c.id}>{c.title}</Select.Option>)}
            </Select>
          </Form.Item>
          <Form.Item name="title" label="情景名称" rules={[{ required: true, message: '必填' }]}>
            <Input placeholder="如：交换机端口 flap 应急处置" />
          </Form.Item>
          <Form.Item name="description" label="情景描述"><Input.TextArea rows={3} /></Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="points_total" label="总分" initialValue={100}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="expected_steps" label="预期步数" initialValue={3}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* 题目 */}
      <Modal
        title={qOpen === 'create' ? '新建题目' : '编辑题目'}
        open={!!qOpen}
        onCancel={() => setQOpen(null)}
        onOk={submitQ}
        destroyOnClose width={620}
      >
        <Form form={qForm} layout="vertical" preserve={false}>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="scenario_id" label="归属情景" rules={[{ required: true, message: '必填' }]}>
                <Select placeholder="选择情景">
                  {scenarios.map(s => <Select.Option key={s.id} value={s.id}>{s.title}</Select.Option>)}
                </Select>
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="question_type" label="题型" initialValue="mcq" rules={[{ required: true, message: '必填' }]}>
                <Segmented block options={[
                  { label: '单选', value: 'mcq' },
                  { label: '多选', value: 'multi' },
                  { label: '问答', value: 'text' },
                ]} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="title" label="题目" rules={[{ required: true, message: '必填' }]}>
            <Input.TextArea rows={2} placeholder="如：端口 flap 的首步处置应该是什么？" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="point_value" label="分值" initialValue={10}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="difficulty" label="难度" initialValue={3}>
                <Segmented block options={[1, 2, 3, 4, 5].map(n => ({ label: DIFF_LABEL[n], value: n }))} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="answer" label="参考答案">
                <Input placeholder="可选，仅管理员可见" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>
    </PageContainer>
  );
}
