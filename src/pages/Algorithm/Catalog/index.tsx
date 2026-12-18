import { PageContainer } from '@ant-design/pro-components';
import { Alert, Button, Space, Table, Tag, Typography, message } from 'antd';
import { useEffect, useState } from 'react';
import { Eye, RefreshCw } from 'lucide-react';
import { getCatalog } from '@/services/algo/releases';
import type { AlgoCatalogRow } from '@/services/algo/types';

export default function AlgoCatalogPage() {
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState<AlgoCatalogRow[]>([]);
  const [cached, setCached] = useState(false);

  async function refresh() {
    setLoading(true);
    try {
      const result = await getCatalog(0);
      setList(result.list);
      setCached(result.cached);
    } catch (err) {
      message.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { refresh(); }, []);

  return (
    <PageContainer
      header={{ title: '能力目录', breadcrumb: undefined }}
      extra={[
        <Button key="refresh" icon={<RefreshCw size={16} />} onClick={refresh} loading={loading}>刷新</Button>,
      ]}
    >
      <Alert
        type="info"
        showIcon
        icon={<Eye size={16} />}
        style={{ marginBottom: 16 }}
        message={cached ? '命中 15 秒缓存' : '实时查询'}
        description="仅展示 published 且审批 approved 未过期的算法。页面只读，供运行时 / 孪生 / 告警模块联调对接。"
      />
      <Table<AlgoCatalogRow>
        size="small"
        rowKey="algoCode"
        loading={loading}
        dataSource={list}
        pagination={{ pageSize: 20 }}
        columns={[
          { title: '算法编码', dataIndex: 'algoCode', width: 160, fixed: 'left' },
          { title: '模型名称', dataIndex: 'modelName', width: 180 },
          { title: '版本', dataIndex: 'modelVersion', width: 100 },
          {
            title: '风险',
            width: 90,
            render: (_, r) => (
              <Tag color={r.riskLevel === 1 ? 'red' : r.riskLevel === 2 ? 'orange' : 'default'}>R{r.riskLevel}</Tag>
            ),
          },
          { title: '执行模式', dataIndex: 'execMode', width: 100 },
          { title: '场景', dataIndex: 'sceneCode', width: 140 },
          { title: '运行时', dataIndex: 'runtimeType', width: 120 },
          {
            title: '调用地址',
            width: 260,
            render: (_, r) => (
              <Typography.Text code copyable style={{ fontSize: 12 }}>{r.callUrl}</Typography.Text>
            ),
          },
        ]}
        scroll={{ x: 1200 }}
      />
    </PageContainer>
  );
}
