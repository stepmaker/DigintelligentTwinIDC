import CircuitMonitor from '../components/CircuitMonitor';

export default function PowerAcInputPage() {
  return (
    <CircuitMonitor
      circuitType="acinput"
      title="市电进线"
      description="进线三相电压/电流、频率、功率与事件"
    />
  );
}
