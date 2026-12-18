import { PageContainer } from '@ant-design/pro-components';
import {
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Progress,
  Row,
  Space,
  Statistic,
  Tag,
} from 'antd';
import { Activity, HardDrive, RefreshCw, Server, Wifi } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createTraceId } from '@/utils/trace';

interface MonitorState {
  memoryUsed: number;
  memoryTotal: number;
  loadMs: number;
  storageKb: number;
  online: boolean;
  itopLatency: number | null;
  itopReachable: boolean;
  checkedAt: string;
}

const formatKb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

const SystemMonitor: React.FC = () => {
  const [state, setState] = useState<MonitorState>({
    memoryUsed: 0,
    memoryTotal: 0,
    loadMs: 0,
    storageKb: 0,
    online: true,
    itopLatency: null,
    itopReachable: false,
    checkedAt: '—',
  });
  const [checking, setChecking] = useState(false);

  const check = useCallback(async () => {
    setChecking(true);
    const started = performance.now();
    let itopReachable = false;
    let latency: number | null = null;
    try {
      const pingStart = performance.now();
      const response = await fetch('/api/itop?version=1.3', {
        method: 'GET',
        cache: 'no-store',
        headers: { 'X-Trace-Id': createTraceId() },
      });
      latency = Math.round(performance.now() - pingStart);
      itopReachable = response.ok || response.status < 500;
    } catch {
      latency = null;
      itopReachable = false;
    }

    const memory = (performance as any).memory;
    const navigation = performance.getEntriesByType(
      'navigation',
    )[0] as PerformanceNavigationTiming | undefined;
    let storageBytes = 0;
    try {
      Object.keys(localStorage).forEach((key) => {
        storageBytes += (localStorage.getItem(key)?.length || 0) * 2;
      });
    } catch {
      storageBytes = 0;
    }

    setState({
      memoryUsed: memory?.usedJSHeapSize || 0,
      memoryTotal: memory?.jsHeapSizeLimit || memory?.totalJSHeapSize || 0,
      loadMs: Math.max(
        Math.round(performance.now() - started),
        navigation
          ? Math.round(
              navigation.domContentLoadedEventEnd - navigation.startTime,
            )
          : 0,
      ),
      storageKb: Math.round(storageBytes / 1024),
      online: navigator.onLine,
      itopLatency: latency,
      itopReachable,
      checkedAt: new Date().toLocaleTimeString('zh-CN'),
    });
    setChecking(false);
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  const memoryPercent =
    state.memoryTotal > 0
      ? Math.round((state.memoryUsed / state.memoryTotal) * 100)
      : 0;

  return (
    <PageContainer
      extra={
        <Button
          icon={<RefreshCw size={14} />}
          loading={checking}
          onClick={check}
        >
          刷新检测
        </Button>
      }
    >
      <Row gutter={16}>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="JS 堆内存"
              value={memoryPercent}
              suffix="%"
              prefix={<HardDrive size={16} />}
              valueStyle={{
                color:
                  memoryPercent > 85
                    ? '#cf1322'
                    : memoryPercent > 65
                      ? '#faad14'
                      : '#3f8600',
              }}
            />
            <Progress
              percent={memoryPercent}
              size="small"
              showInfo={false}
              style={{ marginTop: 8 }}
            />
            <div style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12 }}>
              已用 {formatKb(state.memoryUsed)} / 上限{' '}
              {state.memoryTotal ? formatKb(state.memoryTotal) : '不可用'}
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="iTop 连通性"
              value={state.itopReachable ? '正常' : '不可达'}
              prefix={<Wifi size={16} />}
              valueStyle={{
                color: state.itopReachable ? '#3f8600' : '#cf1322',
              }}
            />
            <div style={{ marginTop: 8 }}>
              {state.itopLatency !== null ? (
                <Tag color="blue">响应 {state.itopLatency} ms</Tag>
              ) : (
                <Tag color="red">无响应</Tag>
              )}
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="页面加载耗时"
              value={state.loadMs}
              suffix="ms"
              prefix={<Activity size={16} />}
            />
            <div style={{ marginTop: 8 }}>
              <Badge
                status={state.loadMs < 2000 ? 'success' : 'warning'}
                text={state.loadMs < 2000 ? '性能良好' : '加载偏慢'}
              />
            </div>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card>
            <Statistic
              title="本地存储占用"
              value={state.storageKb}
              suffix="KB"
              prefix={<Server size={16} />}
            />
            <div style={{ marginTop: 8 }}>
              <Badge
                status={state.online ? 'success' : 'error'}
                text={state.online ? '网络在线' : '网络离线'}
              />
            </div>
          </Card>
        </Col>
      </Row>

      <Card title="运行环境" style={{ marginTop: 16 }}>
        <Descriptions column={2} size="small">
          <Descriptions.Item label="前端版本">
            <Tag color="geekblue">3d-datacenter</Tag>
          </Descriptions.Item>
          <Descriptions.Item label="检测时间">
            {state.checkedAt}
          </Descriptions.Item>
          <Descriptions.Item label="iTop 地址">
            {process.env.ITOP_BASE_URL || 'http://localhost:8080'}
          </Descriptions.Item>
          <Descriptions.Item label="API 账号">
            {process.env.ITOP_API_USER || 'workorder_api'}
          </Descriptions.Item>
          <Descriptions.Item label="API Key">
            {process.env.ITOP_API_KEY ? '已配置（已脱敏）' : '未配置'}
          </Descriptions.Item>
          <Descriptions.Item label="运行模式">
            {process.env.NODE_ENV}
          </Descriptions.Item>
        </Descriptions>
        <Space style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12 }}>
          监控数据来自浏览器 performance API 与 iTop 连通性探测，不对外上报。
        </Space>
      </Card>
    </PageContainer>
  );
};

export default SystemMonitor;
