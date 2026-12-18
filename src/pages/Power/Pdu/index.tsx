import CircuitMonitor from '../components/CircuitMonitor';

export default function PowerPduPage() {
  return (
    <CircuitMonitor
      circuitType="pdu"
      title="精密配电柜"
      description="列头柜/PDU 支路、机柜功率密度与过载"
    />
  );
}
