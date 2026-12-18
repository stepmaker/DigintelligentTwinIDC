import CircuitMonitor from '../components/CircuitMonitor';

export default function PowerDistPage() {
  return (
    <CircuitMonitor
      circuitType="dist"
      title="低压配电与母联"
      description="低压柜与回路、负载率与跳闸事件"
    />
  );
}
