/**
 * 演示指标源（本机 9101/9102/9103）
 *
 * 用途：为 itop_ops 中的 demo_http_* 采集源提供可采集的 /metrics 接口，
 *       使本机即可持续积累指标数据（E5/I0 前置：指标历史）。
 *
 * 用法：node scripts/demo-metrics.js
 *   9101 → 设备（cpu / mem）
 *   9102 → 动环（temp / hum）
 *   9103 → 网络（in / out）
 */
const http = require('node:http');

function round(value, digits = 2) {
  return Number(value.toFixed(digits));
}

function start(port, label, build) {
  let tick = 0;
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith('/metrics')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
      return;
    }
    tick += 1;
    const body = { ...build(tick), ts: Date.now() };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`[demo-metrics] ${label} 已启动: http://127.0.0.1:${port}/metrics`);
  });
  return server;
}

const servers = [
  start(9101, '设备', (tick) => ({
    cpu: round(42 + 12 * Math.sin(tick / 10) + Math.random() * 3),
    mem: round(58 + 8 * Math.sin(tick / 17) + Math.random() * 2),
  })),
  start(9102, '动环', (tick) => ({
    temp: round(24 + 4 * Math.sin(tick / 23) + Math.random() * 0.6),
    hum: round(45 + 6 * Math.sin(tick / 31) + Math.random()),
  })),
  start(9103, '网络', (tick) => ({
    in: Math.round(120000 + 40000 * Math.sin(tick / 13) + Math.random() * 5000),
    out: Math.round(90000 + 30000 * Math.sin(tick / 19) + Math.random() * 4000),
  })),
];

function shutdown() {
  for (const server of servers) server.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
