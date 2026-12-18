import { Button, DatePicker, Form, Input, Modal, Popconfirm, Space } from 'antd';
import { useState } from 'react';
import { getTransitions, parseStatus } from '@/services/workorder/types';
import type {
  TicketTransitionInput,
  TransitionOption,
  WorkOrder,
} from '@/services/workorder/types';

interface Props {
  workOrder: WorkOrder;
  onTransition: (stimulus: string, fields?: TicketTransitionInput) => void;
  loading?: boolean;
}

const INPUT_STIMULI = new Set([
  'ev_assign',
  'ev_reassign',
  'ev_resolve',
  'ev_plan',
]);

/** 按工单类型 + 当前状态渲染可用的流转按钮，并采集 iTop 必填字段 */
const TransitionButtons: React.FC<Props> = ({
  workOrder,
  onTransition,
  loading,
}) => {
  const [pending, setPending] = useState<TransitionOption | null>(null);
  const [form] = Form.useForm();
  const options = getTransitions(
    workOrder.type,
    parseStatus(workOrder.itopStatus),
  );

  const handleOption = (option: TransitionOption) => {
    if (!INPUT_STIMULI.has(option.stimulus)) {
      onTransition(option.stimulus);
      return;
    }
    form.resetFields();
    form.setFieldsValue({
      assignee: workOrder.assignee,
      rollbackPlan: workOrder.rollbackPlan,
    });
    setPending(option);
  };

  const handleSubmit = async () => {
    if (!pending) return;
    const values = await form.validateFields();
    const fields: TicketTransitionInput = {};
    if (values.assignee) fields.assignee = values.assignee.trim();
    if (values.teamName) fields.teamName = values.teamName.trim();
    if (values.changeManager) fields.changeManager = values.changeManager.trim();
    if (values.rollbackPlan) fields.rollbackPlan = values.rollbackPlan.trim();
    if (values.solution) fields.solution = values.solution.trim();
    if (values.startDate) {
      fields.startDate = values.startDate.format('YYYY-MM-DD HH:mm:ss');
    }
    if (values.endDate) {
      fields.endDate = values.endDate.format('YYYY-MM-DD HH:mm:ss');
    }
    const stimulus = pending.stimulus;
    setPending(null);
    onTransition(stimulus, fields);
  };

  return (
    <>
      <Space wrap>
        {options.length === 0 ? (
          <Button disabled>无可用操作</Button>
        ) : (
          options.map((option) =>
            option.confirmMessage ? (
              <Popconfirm
                key={option.stimulus}
                title={option.confirmMessage}
                onConfirm={() => handleOption(option)}
                disabled={loading}
              >
                <Button
                  loading={loading}
                  danger={option.stimulus.includes('reject')}
                >
                  {option.label}
                </Button>
              </Popconfirm>
            ) : (
              <Button
                key={option.stimulus}
                type="primary"
                loading={loading}
                onClick={() => handleOption(option)}
              >
                {option.label}
              </Button>
            ),
          )
        )}
      </Space>

      <Modal
        title={pending?.label || '补充流转信息'}
        open={!!pending}
        onCancel={() => setPending(null)}
        onOk={handleSubmit}
        confirmLoading={loading}
        destroyOnClose
      >
        <Form form={form} layout="vertical">
          {(pending?.stimulus === 'ev_assign' ||
            pending?.stimulus === 'ev_reassign') && (
            <Form.Item
              name="assignee"
              label="负责人"
              rules={[{ required: true, message: '请输入负责人' }]}
            >
              <Input placeholder="iTop 登录名或姓名，例如 admin" />
            </Form.Item>
          )}
          {pending?.stimulus === 'ev_assign' && workOrder.type === 'change' && (
            <>
              <Form.Item
                name="teamName"
                label="处理班组"
                extra="留空自动选择 iTop 中的第一个班组"
              >
                <Input placeholder="班组名称或 ID，例如 Hardware support" />
              </Form.Item>
              <Form.Item
                name="changeManager"
                label="变更经理"
                extra="留空默认使用负责人"
              >
                <Input placeholder="iTop 登录名或姓名，例如 admin" />
              </Form.Item>
            </>
          )}
          {pending?.stimulus === 'ev_resolve' && (
            <Form.Item
              name="solution"
              label="解决方案"
              rules={[{ required: true, message: '请输入解决方案' }]}
            >
              <Input.TextArea rows={4} placeholder="记录处理步骤与恢复结果" />
            </Form.Item>
          )}
          {pending?.stimulus === 'ev_plan' && (
            <>
              <Form.Item
                name="startDate"
                label="计划开始时间"
                rules={[{ required: true, message: '请选择计划开始时间' }]}
              >
                <DatePicker showTime style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item
                name="endDate"
                label="计划结束时间"
                rules={[{ required: true, message: '请选择计划结束时间' }]}
              >
                <DatePicker showTime style={{ width: '100%' }} />
              </Form.Item>
              {workOrder.type === 'change' && (
                <Form.Item
                  name="rollbackPlan"
                  label="回滚方案"
                  rules={[{ required: true, message: '请填写回滚方案（iTop 必填 fallback_plan）' }]}
                >
                  <Input.TextArea rows={3} placeholder="变更失败时的回滚步骤" />
                </Form.Item>
              )}
            </>
          )}
        </Form>
      </Modal>
    </>
  );
};

export default TransitionButtons;
