import CircuitMonitor from '../components/CircuitMonitor';

export default function PowerGenPage() {
  return (
    <CircuitMonitor
      circuitType="gen"
      title="柴油发电机"
      description="运行状态、启动记录、水温、油压与油位"
    />
  );
}
