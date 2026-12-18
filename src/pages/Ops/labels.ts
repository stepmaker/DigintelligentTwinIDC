/** 智慧运维页面的中文展示字典：后端枚举值统一在此映射，未知值原样回退。 */

export const OPS_LEVEL_LABELS: Record<string, string> = {
  critical: '严重',
  major: '重要',
  minor: '次要',
  warning: '警告',
  info: '提示',
};

export const OPS_STATUS_LABELS: Record<string, string> = {
  normal: '正常',
  abnormal: '异常',
  up: '正常',
  down: '异常',
  online: '在线',
  offline: '离线',
  unknown: '未知',
  running: '运行中',
  on: '运行中',
  stopped: '已停止',
  off: '已停止',
  error: '异常',
  success: '成功',
  failed: '失败',
  open: '待处理',
  closed: '已关闭',
  processing: '处理中',
  resolved: '已解决',
  pending: '待处理',
  approved: '已通过',
  rejected: '已驳回',
  cancelled: '已取消',
  reviewed: '已复核',
  recorded: '待复核',
  ignored: '已忽略',
  active: '启用',
  inactive: '停用',
  enabled: '启用',
  disabled: '停用',
  healthy: '健康',
  degraded: '降级',
  faulty: '故障',
  fault: '故障',
};

export const OPS_RESULT_LABELS: Record<string, string> = {
  pass: '通过',
  fail: '未通过',
  unknown: '未检查',
};

export const OPS_TYPE_LABELS: Record<string, string> = {
  physical: '物理机',
  virtual: '虚拟机',
  container: '容器',
  vmware: 'VMware',
  kvm: 'KVM',
  docker: '容器',
  device: '设备',
  cabinet: '机柜',
  datacenter: '数据中心',
  network: '网络设备',
  compute: '算力节点',
  storage: '存储',
  fiber: '光纤',
  copper: '铜缆',
  wireless: '无线',
  connect: '连接',
  contains: '包含',
  system: '系统',
  application: '应用',
  database: '数据库',
  account: '账号',
  security: '安全',
  manual: '手工检查',
  script: '脚本检查',
  agent: 'Agent 检查',
  scan: '扫描',
  siem: 'SIEM',
  itop: 'iTop',
  high: '高',
  medium: '中',
  low: '低',
};

export const opsLabel = (
  value: string | null | undefined,
  dict: Record<string, string>,
  fallback = '-',
): string => {
  if (!value) return fallback;
  return dict[value] || dict[value.toLowerCase()] || value;
};
