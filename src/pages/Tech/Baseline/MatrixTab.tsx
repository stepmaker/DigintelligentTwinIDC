/**
 * T4 基线矩阵：环境 × 资产，偏离高亮
 */
import { Button, Card, Input, Select, Space, Statistic, Table, Tag, Typography, message } from 'antd';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ENVIRONMENT_OPTIONS, environmentLabel, fetchBaselineMatrix } from '@/services/tech/scans';
import type { TechBaselineMatrix, TechBaselineMatrixItem } from '@/services/tech/types';

const ENV_COLORS: Record<string, string> = { prod: 'red', staging: 'orange', test: 'blue' };

export default function MatrixTab() {
  const [environment, setEnvironment] = useState<string | undefined>();
  const [keyword, setKeyword] = useState('');
  const [data, setData] = useState<TechBaselineMatrix | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await fetchBaselineMatrix({
        environment: environment || undefined,
        keyword: keyword.trim() || undefined,
        pageSize: 100,
      });
      setData(result);
    } catch (error) {
      message.error((error as Error).message || '基线矩阵加载失败');
    } finally {
      setLoading(false);
    }
  }, [environment, keyword]);

  useEffect(() => {
    void load();
  }, [load]);

  const environments = data?.environments || ['prod', 'staging', 'test'];

  const columns = [
    { title: '资产编码', dataIndex: 'assetCode', width: 150, fixed: 'left' as const },
    { title: '资产名称', dataIndex: 'assetName', ellipsis: true },
    {
      title: '当前版本', dataIndex: 'currentVersion', width: 120,
      render: (value: string | null) => value || <Typography.Text type="secondary">未登记</Typography.Text>,
    },
    ...environments.map((env) => ({
      title: environmentLabel(env),
      key: env,
      width: 190,
      render: (_: unknown, record: TechBaselineMatrixItem) => {
        const cell = record.cells?.[env];
        if (!cell) return <Typography.Text type="secondary">未纳管</Typography.Text>;
        return (
          <Space direction="vertical" size={0}>
            <Space size={4}>
              <Tag color={ENV_COLORS[env]}>{cell.baselineVersion}</Tag>
              {cell.drift ? <Tag color="red">偏离</Tag> : <Tag color="green">一致</Tag>}
            </Space>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {cell.changeNo || '无变更单'}
            </Typography.Text>
          </Space>
        );
      },
    })),
    {
      title: '偏离数', key: 'driftCount', width: 90,
      render: (_: unknown, record: TechBaselineMatrixItem) =>
        record.driftEnvironments.length > 0
          ? <Tag color="red">{record.driftEnvironments.length}</Tag>
          : <Tag color="green">0</Tag>,
    },
  ];

  return (
    <>
      <Card size="small" style={{ marginBottom: 16 }}>
        <Space wrap>
          <Select
            allowClear
            style={{ width: 140 }}
            placeholder="环境"
            options={ENVIRONMENT_OPTIONS}
            value={environment}
            onChange={setEnvironment}
          />
          <Input
            allowClear
            style={{ width: 220 }}
            placeholder="资产编码 / 名称"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onPressEnter={() => void load()}
          />
          <Button icon={<RefreshCw size={16} />} onClick={() => void load()}>刷新</Button>
        </Space>
      </Card>

      <Card size="small" style={{ marginBottom: 16 }}>
        <Space size={32} wrap>
          <Statistic title="资产总数" value={data?.summary.totalAssets ?? 0} />
          <Statistic title="已纳管" value={data?.summary.baselined ?? 0} />
          <Statistic title="偏离" value={data?.summary.drifted ?? 0} valueStyle={{ color: '#cf1322' }} />
          <Statistic title="未纳管" value={data?.summary.unbaselined ?? 0} />
        </Space>
      </Card>

      <Table<TechBaselineMatrixItem>
        rowKey="assetId"
        size="small"
        loading={loading}
        dataSource={data?.list || []}
        columns={columns}
        scroll={{ x: 1100 }}
        pagination={{ pageSize: 10, showSizeChanger: true }}
      />
    </>
  );
}
