import { Progress, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type { SlaInfo } from '@/services/workorder';

interface Props {
  slaInfo?: SlaInfo;
  /** 紧凑模式：只显示最近一个倒计时（列表页用） */
  compact?: boolean;
}

const toMs = (value?: string): number | undefined => {
  if (!value) return undefined;
  const ms = new Date(value.replace(' ', 'T')).getTime();
  return Number.isFinite(ms) ? ms : undefined;
};

const formatRemaining = (ms: number): string => {
  if (ms <= 0) return '已超时';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
};

/** 响应 / 解决 SLA 双进度条，每秒刷新倒计时 */
const SlaTimeline: React.FC<Props> = ({ slaInfo, compact }) => {
  const [now, setNow] = useState(() => Date.now());
  const initialRemainingRef = useRef<WeakMap<SlaInfo, number>>(new WeakMap());

  useEffect(() => {
    if (!slaInfo) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [slaInfo]);

  if (!slaInfo) {
    return <Typography.Text type="secondary">—</Typography.Text>;
  }

  const buildRow = (label: string, deadline?: string) => {
    const deadlineMs = toMs(deadline);
    if (deadlineMs === undefined) return null;

    const remaining = deadlineMs - now;
    let initial = initialRemainingRef.current.get(slaInfo);
    if (initial === undefined || initial <= 0) {
      initial = Math.max(remaining, 1);
      initialRemainingRef.current.set(slaInfo, initial);
    }

    const percent = Math.max(0, Math.min(100, (remaining / initial) * 100));
    const color =
      remaining < 0 ? '#ff4d4f' : percent < 25 ? '#faad14' : '#52c41a';

    return { label, remaining, percent, color };
  };

  const rows = [
    buildRow('响应 SLA', slaInfo.responseDeadline),
    buildRow('解决 SLA', slaInfo.resolveDeadline),
  ].filter((row): row is NonNullable<typeof row> => row !== null);

  if (rows.length === 0) {
    return <Typography.Text type="secondary">—</Typography.Text>;
  }

  if (compact) {
    const nearest = rows.reduce((prev, cur) =>
      cur.remaining < prev.remaining ? cur : prev,
    );
    return (
      <span style={{ color: nearest.color, fontSize: 12 }}>
        {formatRemaining(nearest.remaining)}
      </span>
    );
  }

  return (
    <Space direction="vertical" style={{ width: '100%' }} size={4}>
      {rows.map((row) => (
        <div key={row.label}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 12,
              marginBottom: 2,
            }}
          >
            <span style={{ color: 'rgba(0,0,0,0.65)' }}>{row.label}</span>
            <span style={{ color: row.color, fontWeight: 500 }}>
              {formatRemaining(row.remaining)}
            </span>
          </div>
          <Progress
            percent={row.percent}
            showInfo={false}
            size="small"
            strokeColor={row.color}
          />
        </div>
      ))}
    </Space>
  );
};

export default SlaTimeline;
