import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import React, { useMemo, useRef } from 'react';
import type { Group } from 'three';

export interface DiagnosisCluster {
  cabinetCode: string;
  alertCount: number;
  maxLevel: string;
  anomalies: number;
  anomalyLevel: string;
}

export interface DiagnosisCapacity {
  cabinetCode: string;
  pressure: number;
  daysToCross: number | null;
  metricCode: string;
}

export interface DiagnosisImpact {
  cabinetCode: string;
  level: string;
  assets: number;
}

export interface DiagnosisOverlayData {
  clusters: DiagnosisCluster[];
  capacity: DiagnosisCapacity[];
  impacted: DiagnosisImpact[];
  /** 业务侧机柜编码 → 3D 机柜 ID 的映射 */
  cabinetIdByCode: Record<string, string>;
}

interface DiagnosisOverlayProps {
  data: DiagnosisOverlayData;
  cabinetPositions: Record<string, [number, number, number]>;
  cabinetHeights: Record<string, number>;
  visible: boolean;
}

const levelColor: Record<string, string> = {
  critical: '#e74c3c',
  major: '#e67e22',
  warning: '#f1c40f',
  info: '#3498db',
};

const pressureColor = (pressure: number) => {
  if (pressure >= 0.8) return '#e74c3c';
  if (pressure >= 0.6) return '#e67e22';
  if (pressure >= 0.35) return '#f1c40f';
  return '#2ecc71';
};

const AlertBeacon: React.FC<{
  position: [number, number, number];
  height: number;
  cluster: DiagnosisCluster;
}> = ({ position, height, cluster }) => {
  const ringRef = useRef<Group>(null);
  const color = levelColor[cluster.maxLevel] || levelColor.info;

  useFrame(({ clock }) => {
    if (!ringRef.current) return;
    const pulse = 1 + Math.sin(clock.getElapsedTime() * 3) * 0.12;
    ringRef.current.scale.set(pulse, pulse, pulse);
  });

  return (
    <group position={position}>
      <group ref={ringRef} position={[0, height / 2 + 0.45, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <mesh>
          <torusGeometry args={[0.34, 0.05, 12, 36]} />
          <meshBasicMaterial color={color} transparent opacity={0.85} />
        </mesh>
      </group>
      <Html position={[0, height / 2 + 0.78, 0]} center style={{ pointerEvents: 'none' }}>
        <div
          style={{
            background: color,
            color: '#fff',
            padding: '2px 7px',
            borderRadius: 10,
            fontSize: 10,
            fontWeight: 700,
            whiteSpace: 'nowrap',
            boxShadow: '0 1px 4px rgba(0,0,0,0.35)',
          }}
        >
          {cluster.alertCount > 0 ? `告警 ${cluster.alertCount}` : ''}
          {cluster.anomalies > 0 ? ` · 异常 ${cluster.anomalies}` : ''}
        </div>
      </Html>
    </group>
  );
};

const CapacityBar: React.FC<{
  position: [number, number, number];
  height: number;
  capacity: DiagnosisCapacity;
}> = ({ position, height, capacity }) => {
  const barHeight = 0.3 + capacity.pressure * 1.4;
  const color = pressureColor(capacity.pressure);
  return (
    <group position={position}>
      <mesh position={[0.34, height / 2 + barHeight / 2 + 0.05, 0]}>
        <boxGeometry args={[0.16, barHeight, 0.16]} />
        <meshStandardMaterial color={color} transparent opacity={0.85} emissive={color} emissiveIntensity={0.35} />
      </mesh>
      <Html position={[0.34, height / 2 + barHeight + 0.16, 0]} center style={{ pointerEvents: 'none' }}>
        <div
          style={{
            background: 'rgba(255,255,255,0.92)',
            color,
            padding: '1px 5px',
            borderRadius: 4,
            fontSize: 9,
            fontWeight: 700,
            whiteSpace: 'nowrap',
            border: `1px solid ${color}`,
          }}
        >
          {(capacity.pressure * 100).toFixed(0)}%
        </div>
      </Html>
    </group>
  );
};

export const DiagnosisOverlay: React.FC<DiagnosisOverlayProps> = ({
  data,
  cabinetPositions,
  cabinetHeights,
  visible,
}) => {
  const byCabinet = useMemo(() => {
    const resolve = (code: string) => data.cabinetIdByCode[code] || code;
    const clusterMap = new Map<string, DiagnosisCluster>();
    const capacityMap = new Map<string, DiagnosisCapacity>();
    const impactMap = new Map<string, DiagnosisImpact>();
    for (const item of data.clusters) clusterMap.set(resolve(item.cabinetCode), item);
    for (const item of data.capacity) {
      const key = resolve(item.cabinetCode);
      const current = capacityMap.get(key);
      if (!current || item.pressure > current.pressure) capacityMap.set(key, item);
    }
    for (const item of data.impacted) {
      const key = resolve(item.cabinetCode);
      const current = impactMap.get(key);
      if (!current) impactMap.set(key, item);
    }
    return { clusterMap, capacityMap, impactMap };
  }, [data]);

  if (!visible) return null;

  return (
    <group>
      {Object.entries(cabinetPositions).map(([cabinetId, position]) => {
        const cluster = byCabinet.clusterMap.get(cabinetId);
        const capacity = byCabinet.capacityMap.get(cabinetId);
        const impacted = byCabinet.impactMap.get(cabinetId);
        if (!cluster && !capacity && !impacted) return null;
        const height = cabinetHeights[cabinetId] || 1.87;
        return (
          <group key={cabinetId}>
            {impacted && (
              <mesh position={[position[0], position[1] + height / 2, position[2]]}>
                <boxGeometry args={[0.95, height, 0.65]} />
                <meshBasicMaterial color="#fa8c16" wireframe transparent opacity={0.55} />
              </mesh>
            )}
            {cluster && (cluster.alertCount > 0 || cluster.anomalies > 0) && (
              <AlertBeacon position={position} height={height} cluster={cluster} />
            )}
            {capacity && <CapacityBar position={position} height={height} capacity={capacity} />}
          </group>
        );
      })}
    </group>
  );
};

export default DiagnosisOverlay;
