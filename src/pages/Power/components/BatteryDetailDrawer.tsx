import { Alert, Descriptions, Drawer, Space, Tag, Typography } from 'antd';
import type { PowerBattery } from '@/services/power';
import PowerMetricChart from './PowerMetricChart';
import { formatNumber } from './PowerPolling';

interface BatteryDetailDrawerProps {
  open: boolean;
  battery?: PowerBattery;
  onClose: () => void;
}

const METRICS = [
  { code: 'pw_bat_string_v', label: '组压', unit: 'V' },
  { code: 'pw_bat_delta_v', label: '单体压差', unit: 'V' },
  { code: 'pw_bat_backup_min', label: '后备时长', unit: 'min' },
  { code: 'pw_bat_capacity_ah', label: '额定容量', unit: 'Ah' },
  { code: 'pw_bat_temp', label: '温度', unit: '℃' },
];

export default function BatteryDetailDrawer({
  open,
  battery,
  onClose,
}: BatteryDetailDrawerProps) {
  const remaining = battery?.remainingDays ?? null;
  const advice =
    remaining === null
      ? '样本不足，先补充投运日期/循环/容量/内阻后再评估。'
      : remaining < 90
        ? `剩余 ${remaining} 天，建议纳入近 3 个月更换计划。`
        : remaining < 180
          ? `剩余 ${remaining} 天，建议安排核容试验并持续观察压差。`
          : `剩余 ${remaining} 天，按季度巡检即可。`;

  return (
    <Drawer
      title={battery ? battery.batteryName || battery.batteryCode : '电池详情'}
      width={680}
      open={open}
      onClose={onClose}
    >
      {battery ? (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type={
              battery.status === 'critical'
                ? 'error'
                : battery.status === 'warning'
                  ? 'warning'
                  : battery.status === 'insufficient'
                    ? 'info'
                    : 'success'
            }
            showIcon
            message={`健康度 ${formatNumber(battery.healthScore, 0)}% · 建议：${advice}`}
          />
          <Descriptions size="small" column={2} bordered>
            <Descriptions.Item label="所属资产">
              {battery.assetName || battery.assetId}
            </Descriptions.Item>
            <Descriptions.Item label="算法版本">
              {battery.sohVersion ? <Tag>{battery.sohVersion}</Tag> : '--'}
            </Descriptions.Item>
            <Descriptions.Item label="投运日期">{battery.installTime || '--'}</Descriptions.Item>
            <Descriptions.Item label="设计寿命">
              {battery.designLifeYears ?? '--'} 年
            </Descriptions.Item>
            <Descriptions.Item label="循环次数">{battery.cycleCount ?? '--'}</Descriptions.Item>
            <Descriptions.Item label="容量保持率">
              {battery.capacityRate === null ? '--' : `${battery.capacityRate}%`}
            </Descriptions.Item>
            <Descriptions.Item label="内阻">
              {battery.internalResistance === null
                ? '--'
                : `${battery.internalResistance} mΩ`}
            </Descriptions.Item>
            <Descriptions.Item label="剩余天数">
              {remaining === null ? '--' : `${remaining} 天`}
            </Descriptions.Item>
          </Descriptions>

          {battery.sohDetail ? (
            <Descriptions size="small" column={3} bordered title="健康度扣分明细">
              <Descriptions.Item label="容量 60%">
                {formatNumber(battery.sohDetail.capacityScore, 1)}
              </Descriptions.Item>
              <Descriptions.Item label="循环 20%">
                {formatNumber(battery.sohDetail.cycleScore, 1)}
              </Descriptions.Item>
              <Descriptions.Item label="役龄 20%">
                {formatNumber(battery.sohDetail.ageScore, 1)}
              </Descriptions.Item>
              <Descriptions.Item label="内阻惩罚">
                -{formatNumber(battery.sohDetail.resistancePenalty, 1)}
              </Descriptions.Item>
              <Descriptions.Item label="服役天数">
                {battery.sohDetail.ageDays ?? '--'}
              </Descriptions.Item>
              <Descriptions.Item label="设计天数">
                {battery.sohDetail.designDays ?? '--'}
              </Descriptions.Item>
            </Descriptions>
          ) : null}

          <div>
            <Typography.Title level={5} style={{ marginTop: 0 }}>
              遥测趋势（近 6 小时）
            </Typography.Title>
            <PowerMetricChart assetId={battery.assetId} metrics={METRICS} />
          </div>
        </Space>
      ) : null}
    </Drawer>
  );
}
