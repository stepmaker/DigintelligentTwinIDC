import CircuitMonitor from '../components/CircuitMonitor';

export default function PowerUpsPage() {
  return (
    <CircuitMonitor
      circuitType="ups"
      title="不间断电源"
      description="输入/输出/旁路、运行模式、负载率与电池可支撑时长"
    />
  );
}
