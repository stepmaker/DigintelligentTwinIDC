import CircuitMonitor from '../components/CircuitMonitor';

export default function PowerSpdPage() {
  return (
    <CircuitMonitor
      circuitType="spd"
      title="防雷与接地"
      description="SPD 状态、雷击计数与接地电阻趋势"
    />
  );
}
