import { Tag } from 'antd';
import { STATUS_DISPLAY } from '@/services/workorder/types';

interface Props {
  itopStatus?: string;
}

/** iTop 状态 → 彩色 Tag；未知状态原样展示，不崩溃 */
const TicketStatusTag: React.FC<Props> = ({ itopStatus }) => {
  const status = itopStatus || '';
  const display = STATUS_DISPLAY[status];
  if (!display) {
    return <Tag>{status || '未知'}</Tag>;
  }
  return <Tag color={display.color}>{display.label}</Tag>;
};

export default TicketStatusTag;
