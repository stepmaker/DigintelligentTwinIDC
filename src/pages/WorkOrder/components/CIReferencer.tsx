import { Select, Spin } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { getCabinets } from '@/services/idc/cabinet';
import { getAllDatacenters } from '@/services/idc/datacenter';
import { getDevices } from '@/services/idc/device';
import type { CIBinding } from '@/services/workorder';

interface Props {
  value?: CIBinding[];
  onChange?: (value: CIBinding[]) => void;
  disabled?: boolean;
}

const TYPE_LABEL: Record<CIBinding['type'], string> = {
  datacenter: '机房',
  cabinet: '机柜',
  device: '设备',
};

const toOptionKey = (ci: CIBinding) => `${ci.type}:${ci.id}`;

/** CI 多选参照器：机房 / 机柜 / 设备 */
const CIReferencer: React.FC<Props> = ({ value, onChange, disabled }) => {
  const [loading, setLoading] = useState(false);
  const [bindings, setBindings] = useState<CIBinding[]>([]);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      try {
        const [dcRes, cabRes, devRes] = await Promise.all([
          getAllDatacenters(),
          getCabinets({ current: 1, pageSize: 500 }),
          getDevices({ current: 1, pageSize: 500 }),
        ]);

        const list: CIBinding[] = [];
        (dcRes?.data ?? []).forEach((dc) => {
          list.push({ type: 'datacenter', id: dc.id, name: dc.name });
        });
        (cabRes?.data ?? []).forEach((cab) => {
          list.push({ type: 'cabinet', id: cab.id, name: cab.name });
        });
        (devRes?.data ?? []).forEach((dev) => {
          list.push({ type: 'device', id: dev.id, name: dev.name });
        });

        if (!cancelled) setBindings(list);
      } catch (error) {
        console.error('[CIReferencer] load assets failed:', error);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const bindingMap = useMemo(() => {
    const map = new Map<string, CIBinding>();
    bindings.forEach((item) => {
      map.set(toOptionKey(item), item);
    });
    return map;
  }, [bindings]);

  const options = useMemo(
    () =>
      bindings.map((item) => ({
        value: toOptionKey(item),
        label: `[${TYPE_LABEL[item.type]}] ${item.name} (${item.id})`,
      })),
    [bindings],
  );

  const selectedKeys = (value ?? []).map(toOptionKey);

  return (
    <Spin spinning={loading}>
      <Select
        mode="multiple"
        disabled={disabled}
        allowClear
        placeholder="选择关联的机房 / 机柜 / 设备"
        style={{ width: '100%' }}
        value={selectedKeys}
        options={options}
        showSearch
        optionFilterProp="label"
        maxTagCount="responsive"
        onChange={(keys: string[]) => {
          const next = keys
            .map((key) => bindingMap.get(key))
            .filter((item): item is CIBinding => !!item);
          onChange?.(next);
        }}
      />
    </Spin>
  );
};

export default CIReferencer;
