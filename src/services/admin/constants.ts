/**
 * 后台管理模块 · 静态定义（角色 / 权限 / 菜单 / 默认用户 / 字典）
 *
 * 注意：本文件是纯数据定义，不依赖浏览器 API，
 * 因此 mock/user.ts 在 Node 侧也可以直接引用。
 */
import type {
  AdminUser,
  AuditLog,
  ChangeWindow,
  DataStandard,
  DataStandardDomain,
  DataStandardType,
  MenuNode,
  PermissionDefinition,
  Role,
  ServiceCatalogItem,
  SlaPolicy,
  TicketTemplate,
} from './types';

/** 权限编码常量 */
export const PERMISSIONS = {
  WORKORDER_CREATE: 'workorder:create',
  WORKORDER_TRANSITION: 'workorder:transition',
  WORKORDER_APPROVE: 'workorder:approve',
  ADMIN_READ: 'admin:read',
  ADMIN_WRITE: 'admin:write',
  AUDIT_EXPORT: 'audit:export',
  ASSET_EDIT: 'asset:edit',
  GOVERNANCE_READ: 'governance:read',
  GOVERNANCE_WRITE: 'governance:write',
  GOVERNANCE_EXECUTE: 'governance:execute',
  GOVERNANCE_EXPORT: 'governance:export',
  OPS_READ: 'ops:read',
  OPS_WRITE: 'ops:write',
  OPS_EXECUTE: 'ops:execute',
  OPS_EXPORT: 'ops:export',
  OPS_ALERT_ACK: 'ops:alert:ack',
  POWER_READ: 'power:read',
  POWER_WRITE: 'power:write',
  POWER_EXECUTE: 'power:execute',
  POWER_EXPORT: 'power:export',
  ALGO_READ: 'algo:read',
  ALGO_WRITE: 'algo:write',
  ALGO_EXECUTE: 'algo:execute',
  ALGO_EXPORT: 'algo:export',
  TECH_READ: 'tech:read',
  TECH_WRITE: 'tech:write',
  TECH_EXECUTE: 'tech:execute',
  TECH_EXPORT: 'tech:export',
  AGENT_READ: 'agent:read',
  AGENT_WRITE: 'agent:write',
  AGENT_TRAIN_LEARN: 'agent:train:learn',
  AGENT_TRAIN_AUTHOR: 'agent:train:author',
  AGENT_TRAIN_REVIEW: 'agent:train:review',
  AGENT_TRAIN_ADMIN: 'agent:train:admin',
} as const;

/** 权限项清单（角色权限矩阵的行） */
export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  {
    code: PERMISSIONS.WORKORDER_CREATE,
    name: '工单创建',
    group: '工单',
    description: '可新建故障 / 变更 / 服务请求工单',
  },
  {
    code: PERMISSIONS.WORKORDER_TRANSITION,
    name: '工单流转',
    group: '工单',
    description: '可执行指派、挂起、解决、关闭等状态流转',
  },
  {
    code: PERMISSIONS.WORKORDER_APPROVE,
    name: '工单审批',
    group: '工单',
    description: '可审批变更 / 服务请求工单',
  },
  {
    code: PERMISSIONS.ADMIN_READ,
    name: '后台只读',
    group: '后台管理',
    description: '可访问后台管理模块并查看配置',
  },
  {
    code: PERMISSIONS.ADMIN_WRITE,
    name: '后台管理',
    group: '后台管理',
    description: '可维护用户、角色、菜单、字典等后台数据',
  },
  {
    code: PERMISSIONS.AUDIT_EXPORT,
    name: '合规导出',
    group: '合规',
    description: '可导出审计日志与合规报告',
  },
  {
    code: PERMISSIONS.ASSET_EDIT,
    name: '资产编辑',
    group: '资产',
    description: '可修改机房 / 机柜 / 设备主数据',
  },
  {
    code: PERMISSIONS.GOVERNANCE_READ,
    name: '治理只读',
    group: '数据治理',
    description: '可访问数据标准、元数据、数据地图与资产台账',
  },
  {
    code: PERMISSIONS.GOVERNANCE_WRITE,
    name: '治理编辑',
    group: '数据治理',
    description: '可维护字典、编码规范、值域与质量规则',
  },
  {
    code: PERMISSIONS.GOVERNANCE_EXECUTE,
    name: '治理执行',
    group: '数据治理',
    description: '可触发采集、清洗、质量校验与规则试算',
  },
  {
    code: PERMISSIONS.GOVERNANCE_EXPORT,
    name: '治理导出',
    group: '数据治理',
    description: '可导出台账与质量结果',
  },
  {
    code: PERMISSIONS.OPS_READ,
    name: '运维只读',
    group: '运维',
    description: '可查看总览、采集、告警、设备与动环数据',
  },
  {
    code: PERMISSIONS.OPS_WRITE,
    name: '运维编辑',
    group: '运维',
    description: '可维护采集源、采集任务与告警规则',
  },
  {
    code: PERMISSIONS.OPS_EXECUTE,
    name: '运维执行',
    group: '运维',
    description: '可测试采集源、手动触发采集任务',
  },
  {
    code: PERMISSIONS.OPS_EXPORT,
    name: '运维导出',
    group: '运维',
    description: '可导出运维列表与报表数据',
  },
  {
    code: PERMISSIONS.OPS_ALERT_ACK,
    name: '告警处置',
    group: '运维',
    description: '可确认、清除、关闭告警',
  },
  {
    code: PERMISSIONS.POWER_READ,
    name: '电源查看',
    group: '电源管理',
    description: '可查看电源总览、供电拓扑、回路、电池与分析数据',
  },
  {
    code: PERMISSIONS.POWER_WRITE,
    name: '电源编辑',
    group: '电源管理',
    description: '可维护电源回路、电池台账与电源采集配置',
  },
  {
    code: PERMISSIONS.POWER_EXECUTE,
    name: '电源执行',
    group: '电源管理',
    description: '可发起与执行电源控制申请（默认预执行，需审批）',
  },
  {
    code: PERMISSIONS.POWER_EXPORT,
    name: '电源导出',
    group: '电源管理',
    description: '可导出电源容量、能耗与事件数据',
  },
  {
    code: PERMISSIONS.ALGO_READ,
    name: '算法治理只读',
    group: '算法治理',
    description: '可查看算法资产、门禁、发布、评估与审计数据',
  },
  {
    code: PERMISSIONS.ALGO_WRITE,
    name: '算法治理编辑',
    group: '算法治理',
    description: '可登记算法资产、算法包与门禁规则',
  },
  {
    code: PERMISSIONS.ALGO_EXECUTE,
    name: '算法门禁与发布执行',
    group: '算法治理',
    description: '可执行门禁判定、准入复核、发布与回滚',
  },
  {
    code: PERMISSIONS.ALGO_EXPORT,
    name: '算法治理导出',
    group: '算法治理',
    description: '可导出门禁明细、审计事件与治理报表',
  },
  {
    code: PERMISSIONS.TECH_READ,
    name: '技术治理只读',
    group: '技术治理',
    description: '可查看技术资产、准入、基线与供应链风险数据',
  },
  {
    code: PERMISSIONS.TECH_WRITE,
    name: '技术治理编辑',
    group: '技术治理',
    description: '可登记技术资产、版本、制品与门禁规则',
  },
  {
    code: PERMISSIONS.TECH_EXECUTE,
    name: '技术治理执行',
    group: '技术治理',
    description: '可执行审批、基线纳管、变更执行与漏洞处置',
  },
  {
    code: PERMISSIONS.TECH_EXPORT,
    name: '技术治理导出',
    group: '技术治理',
    description: '可导出技术治理审计事件与业务报表',
  },
  {
    code: PERMISSIONS.AGENT_READ,
    name: '智能体只读',
    group: 'AI 智能体',
    description: '可查看智能体总览、编排、安全与会话证据链',
  },
  {
    code: PERMISSIONS.AGENT_WRITE,
    name: '智能体操作',
    group: 'AI 智能体',
    description: '可触发诊断、生成工单草稿与故障简报',
  },
  {
    code: PERMISSIONS.AGENT_TRAIN_LEARN,
    name: '实训学习',
    group: 'AI 智能体',
    description: '可参加课程、沙盘演练与考试',
  },
  {
    code: PERMISSIONS.AGENT_TRAIN_AUTHOR,
    name: '实训编制',
    group: 'AI 智能体',
    description: '可维护课程、情景与题库，并审核发布',
  },
  {
    code: PERMISSIONS.AGENT_TRAIN_REVIEW,
    name: '实训复评',
    group: 'AI 智能体',
    description: '可复核 AI 评分与申诉，查看他人学习档案',
  },
  {
    code: PERMISSIONS.AGENT_TRAIN_ADMIN,
    name: '实训管理',
    group: 'AI 智能体',
    description: '可执行沙盘重置、配额与数据源配置',
  },
];

/** 预设角色（与文档 9.1 权限矩阵一致） */
export const ROLE_DEFINITIONS: Role[] = [
  {
    code: 'admin',
    name: '管理员',
    description: '全部权限，可维护后台配置',
    permissions: ['*'],
    builtin: true,
  },
  {
    code: 'engineer',
    name: '工程师',
    description: '工单创建 / 流转 / 审批，后台只读',
    permissions: [
      PERMISSIONS.WORKORDER_CREATE,
      PERMISSIONS.WORKORDER_TRANSITION,
      PERMISSIONS.WORKORDER_APPROVE,
      PERMISSIONS.ADMIN_READ,
      PERMISSIONS.GOVERNANCE_READ,
      PERMISSIONS.GOVERNANCE_WRITE,
      PERMISSIONS.GOVERNANCE_EXECUTE,
      PERMISSIONS.GOVERNANCE_EXPORT,
      PERMISSIONS.OPS_READ,
      PERMISSIONS.OPS_WRITE,
      PERMISSIONS.OPS_EXECUTE,
      PERMISSIONS.OPS_EXPORT,
      PERMISSIONS.OPS_ALERT_ACK,
      PERMISSIONS.POWER_READ,
      PERMISSIONS.POWER_WRITE,
      PERMISSIONS.POWER_EXECUTE,
      PERMISSIONS.POWER_EXPORT,
      PERMISSIONS.ALGO_READ,
      PERMISSIONS.ALGO_WRITE,
      PERMISSIONS.ALGO_EXECUTE,
      PERMISSIONS.ALGO_EXPORT,
      PERMISSIONS.TECH_READ,
      PERMISSIONS.TECH_WRITE,
      PERMISSIONS.TECH_EXECUTE,
      PERMISSIONS.AGENT_READ,
      PERMISSIONS.AGENT_WRITE,
      PERMISSIONS.AGENT_TRAIN_LEARN,
      PERMISSIONS.AGENT_TRAIN_AUTHOR,
      PERMISSIONS.AGENT_TRAIN_REVIEW,
    ],
    builtin: true,
  },
  {
    code: 'operator',
    name: '运维员',
    description: '工单创建与流转，无后台权限',
    permissions: [
      PERMISSIONS.WORKORDER_CREATE,
      PERMISSIONS.WORKORDER_TRANSITION,
      PERMISSIONS.GOVERNANCE_READ,
      PERMISSIONS.GOVERNANCE_EXECUTE,
      PERMISSIONS.OPS_READ,
      PERMISSIONS.OPS_EXECUTE,
      PERMISSIONS.OPS_ALERT_ACK,
      PERMISSIONS.POWER_READ,
      PERMISSIONS.POWER_EXECUTE,
      PERMISSIONS.ALGO_READ,
      PERMISSIONS.ALGO_EXECUTE,
      PERMISSIONS.TECH_READ,
      PERMISSIONS.TECH_EXECUTE,
      PERMISSIONS.AGENT_READ,
      PERMISSIONS.AGENT_TRAIN_LEARN,
    ],
    builtin: true,
  },
  {
    code: 'viewer',
    name: '访客',
    description: '只读，不可创建或流转工单',
    permissions: [
      PERMISSIONS.GOVERNANCE_READ,
      PERMISSIONS.OPS_READ,
      PERMISSIONS.POWER_READ,
      PERMISSIONS.ALGO_READ,
      PERMISSIONS.TECH_READ,
      PERMISSIONS.AGENT_READ,
      PERMISSIONS.AGENT_TRAIN_LEARN,
    ],
    builtin: true,
  },
];

/** 默认用户（登录账号同名，密码统一为 ant.design） */
export const DEFAULT_USERS: AdminUser[] = [
  {
    id: 'u-admin',
    username: 'admin',
    name: 'Serati Ma',
    email: 'admin@dc.local',
    department: '基础设施部',
    role: 'admin',
    status: 'active',
    dataScope: { type: 'all' },
    createdAt: '2025-01-01T00:00:00.000Z',
  },
  {
    id: 'u-engineer',
    username: 'engineer',
    name: '李工',
    email: 'engineer@dc.local',
    department: '机房运维组',
    role: 'engineer',
    status: 'active',
    dataScope: { type: 'rooms', roomIds: ['dc-001'] },
    createdAt: '2025-02-11T00:00:00.000Z',
  },
  {
    id: 'u-operator',
    username: 'operator',
    name: '王运维',
    email: 'operator@dc.local',
    department: '值班运维组',
    role: 'operator',
    status: 'active',
    dataScope: { type: 'rooms', roomIds: ['dc-001', 'dc-002'] },
    createdAt: '2025-03-06T00:00:00.000Z',
  },
  {
    id: 'u-viewer',
    username: 'viewer',
    name: '观察员',
    email: 'viewer@dc.local',
    department: '审计部',
    role: 'viewer',
    status: 'active',
    dataScope: { type: 'all' },
    createdAt: '2025-04-18T00:00:00.000Z',
  },
  {
    id: 'u-demo',
    username: 'user',
    name: '演示用户',
    email: 'demo@dc.local',
    department: '基础设施部',
    role: 'operator',
    status: 'active',
    dataScope: { type: 'all' },
    createdAt: '2025-05-20T00:00:00.000Z',
  },
];

/** 菜单树（与 config/routes.ts 的可见菜单保持一致） */
export const MENU_TREE: MenuNode[] = [
  { key: '/dashboard', title: '控制台', path: '/dashboard' },
  { key: '/datacenter3d', title: '3D 机房', path: '/datacenter3d' },
  { key: '/resource-tree', title: '资源树', path: '/resource-tree' },
  { key: '/layout', title: '机房布局', path: '/layout' },
  {
    key: '/idc',
    title: '资源管理',
    path: '/idc',
    children: [
      { key: '/idc/datacenter', title: '数据中心', path: '/idc/datacenter' },
      { key: '/idc/cabinet', title: '机柜管理', path: '/idc/cabinet' },
      { key: '/idc/device', title: '设备管理', path: '/idc/device' },
      { key: '/idc/template', title: '设备模板', path: '/idc/template' },
      { key: '/idc/pdu', title: 'PDU 设备', path: '/idc/pdu' },
    ],
  },
  {
    key: '/power',
    title: '电源管理',
    path: '/power',
    children: [
      { key: '/power/overview', title: '电源总览', path: '/power/overview' },
      { key: '/power/topology', title: '供电拓扑', path: '/power/topology' },
      { key: '/power/acinput', title: '市电进线', path: '/power/acinput' },
      { key: '/power/dist', title: '低压配电与母联', path: '/power/dist' },
      { key: '/power/ups', title: '不间断电源', path: '/power/ups' },
      { key: '/power/battery', title: '蓄电池组', path: '/power/battery' },
      { key: '/power/pdu', title: '精密配电柜', path: '/power/pdu' },
      { key: '/power/gen', title: '柴油发电机', path: '/power/gen' },
      { key: '/power/spd', title: '防雷与接地', path: '/power/spd' },
      { key: '/power/analysis', title: '能效与容量', path: '/power/analysis' },
      { key: '/power/alert', title: '电源告警', path: '/power/alert' },
      { key: '/power/control', title: '控制审批', path: '/power/control' },
      { key: '/power/audit', title: '操作审计', path: '/power/audit' },
    ],
  },
  {
    key: '/network',
    title: '网络管理',
    path: '/network',
    children: [
      { key: '/network/connection', title: '连线管理', path: '/network/connection' },
      { key: '/network/port', title: '端口配置', path: '/network/port' },
      { key: '/network/topology', title: '网络拓扑', path: '/network/topology' },
    ],
  },
  {
    key: '/monitor',
    title: '监控中心',
    path: '/monitor',
    children: [
      { key: '/monitor/environment', title: '环境监控', path: '/monitor/environment' },
      { key: '/monitor/alert', title: '告警中心', path: '/monitor/alert' },
    ],
  },
  {
    key: '/digital-ops',
    title: '数字运维',
    path: '/digital-ops',
    children: [
      { key: '/ops/overview', title: '运维总览', path: '/ops/overview' },
      { key: '/ops/collect', title: '采集管理', path: '/ops/collect' },
      { key: '/ops/alert', title: '告警中心', path: '/ops/alert' },
      { key: '/ops/device', title: '设备运维', path: '/ops/device' },
      { key: '/ops/donghuan', title: '动环运维', path: '/ops/donghuan' },
      { key: '/ops/storage', title: '存储运维', path: '/ops/storage' },
      { key: '/ops/network', title: '网络运维', path: '/ops/network' },
      { key: '/ops/security', title: '安全运维', path: '/ops/security' },
      { key: '/ops/compute', title: '算力运维', path: '/ops/compute' },
      { key: '/ops/report', title: '运维报表', path: '/ops/report' },
    ],
  },
  {
    key: '/ops',
    title: '智能运维',
    path: '/ops',
    children: [
      { key: '/ops/topology', title: '运维拓扑', path: '/ops/topology' },
      { key: '/ops/scene', title: '智能场景', path: '/ops/scene' },
      { key: '/ops/model', title: '模型登记', path: '/ops/model' },
      { key: '/ops/knowledge', title: '运维知识', path: '/ops/knowledge' },
      { key: '/ops/perception', title: '智能感知', path: '/ops/perception' },
      { key: '/ops/diagnosis', title: '诊断与预测', path: '/ops/diagnosis' },
      { key: '/ops/decision', title: '决策与执行', path: '/ops/decision' },
      { key: '/ops/adaptive', title: '自适应与运营', path: '/ops/adaptive' },
    ],
  },
  {
    key: '/workorder',
    title: '工单管理',
    path: '/workorder',
    children: [
      { key: '/workorder/list', title: '工单列表', path: '/workorder/list' },
      { key: '/workorder/kanban', title: '工单看板', path: '/workorder/kanban' },
      { key: '/workorder/stats', title: '统计分析', path: '/workorder/stats' },
    ],
  },
  {
    key: '/admin',
    title: '系统管理',
    path: '/admin',
    children: [
      { key: '/admin/rbac/user', title: '用户管理', path: '/admin/rbac/user' },
      { key: '/admin/rbac/role', title: '角色管理', path: '/admin/rbac/role' },
      { key: '/admin/rbac/menu', title: '菜单管理', path: '/admin/rbac/menu' },
      {
        key: '/admin/rbac/permission',
        title: '数据权限',
        path: '/admin/rbac/permission',
      },
      { key: '/admin/data/sync', title: 'CI 同步日志', path: '/admin/data/sync' },
      { key: '/admin/data/monitor', title: '系统监控', path: '/admin/data/monitor' },
      {
        key: '/admin/standard/catalog',
        title: '服务目录',
        path: '/admin/standard/catalog',
      },
      {
        key: '/admin/standard/sla',
        title: 'SLA 策略',
        path: '/admin/standard/sla',
      },
      {
        key: '/admin/standard/window',
        title: '变更窗口',
        path: '/admin/standard/window',
      },
      {
        key: '/admin/standard/template',
        title: '工单模板',
        path: '/admin/standard/template',
      },
      {
        key: '/admin/compliance/audit',
        title: '审计日志',
        path: '/admin/compliance/audit',
      },
      {
        key: '/admin/compliance/export',
        title: '合规导出',
        path: '/admin/compliance/export',
      },
      {
        key: '/admin/compliance/report',
        title: '合规报告',
        path: '/admin/compliance/report',
      },
      {
        key: '/admin/system/settings',
        title: '系统设置',
        path: '/admin/system/settings',
      },
      {
        key: '/admin/system/dependency',
        title: '依赖审计',
        path: '/admin/system/dependency',
      },
    ],
  },
  {
    key: '/governance',
    title: '数据治理',
    path: '/governance',
    children: [
      {
        key: '/governance/standard',
        title: '数据标准管理',
        path: '/governance/standard',
      },
    ],
  },
];

/** 数据标准域定义 */
export const DATA_STANDARD_DOMAINS: {
  value: DataStandardDomain;
  label: string;
  description: string;
}[] = [
  {
    value: 'room',
    label: '机房标准',
    description: '机房基础属性、环境参数与空间规划标准',
  },
  {
    value: 'resource',
    label: '资源标准',
    description: '设备、资产与机柜资源属性标准',
  },
  {
    value: 'power',
    label: '电源标准',
    description: '供配电、UPS 与电池参数标准',
  },
  {
    value: 'network',
    label: '网络标准',
    description: 'IP、VLAN、链路与端口标准',
  },
];

/** 各数据域下的标准分类 */
export const DATA_STANDARD_CATEGORIES: Record<DataStandardDomain, string[]> = {
  room: ['基础属性', '环境参数', '空间规划'],
  resource: ['设备属性', '资产信息', '生命周期'],
  power: ['供电参数', 'UPS', '电池'],
  network: ['IP 与 VLAN', '链路', '端口'],
};

/** 字段类型选项 */
export const DATA_STANDARD_TYPES: {
  value: DataStandardType;
  label: string;
}[] = [
  { value: 'string', label: '文本' },
  { value: 'number', label: '数值' },
  { value: 'enum', label: '枚举' },
  { value: 'boolean', label: '布尔' },
  { value: 'date', label: '日期' },
];

const DOMAIN_LABELS: Record<DataStandardDomain, string> = {
  room: '机房',
  resource: '资源',
  power: '电源',
  network: '网络',
};

/** 导出时使用的域显示名 */
export const getDataStandardDomainLabel = (domain: DataStandardDomain) =>
  DOMAIN_LABELS[domain] ?? domain;

const std = (
  id: string,
  domain: DataStandardDomain,
  code: string,
  name: string,
  category: string,
  dataType: DataStandardType,
  extra: Partial<DataStandard> = {},
): DataStandard => ({
  id,
  domain,
  code,
  name,
  category,
  dataType,
  required: false,
  enabled: true,
  version: 'V1.0',
  updatedAt: '2026-11-12T09:00:00.000Z',
  ...extra,
});

/** 预置数据标准（机房 / 资源 / 电源 / 网络） */
export const DEFAULT_DATA_STANDARDS: DataStandard[] = [
  // ---------- 机房 ----------
  std('s-room-01', 'room', 'room_code', '机房编码', '基础属性', 'string', {
    required: true,
    description: '机房的唯一编码，如 DC-BJ-01',
  }),
  std('s-room-02', 'room', 'room_name', '机房名称', '基础属性', 'string', {
    required: true,
    description: '机房中文名称，用于列表与拓扑展示',
  }),
  std('s-room-03', 'room', 'room_level', '机房等级', '基础属性', 'enum', {
    required: true,
    valueRange: 'A级|B级|C级',
    description: '依据 GB 50174 划分的机房等级',
  }),
  std('s-room-04', 'room', 'room_area', '建筑面积', '空间规划', 'number', {
    unit: '㎡',
    valueRange: '0-100000',
    description: '机房总建筑面积',
  }),
  std('s-room-05', 'room', 'room_rack_capacity', '机柜容量', '空间规划', 'number', {
    unit: '个',
    required: true,
    valueRange: '1-10000',
    description: '机房可容纳的标准机柜数量',
  }),
  std('s-room-06', 'room', 'room_temp', '温度范围', '环境参数', 'number', {
    unit: '℃',
    required: true,
    valueRange: '18-27',
    description: '机房冷通道推荐温度区间',
  }),
  std('s-room-07', 'room', 'room_humidity', '湿度范围', '环境参数', 'number', {
    unit: '%RH',
    required: true,
    valueRange: '30-70',
    description: '机房相对湿度控制区间',
  }),
  std('s-room-08', 'room', 'room_availability', '可用性等级', '基础属性', 'enum', {
    valueRange: 'T1|T2|T3|T4',
    description: '机房可用性分级（Uptime Institute）',
  }),
  std('s-room-09', 'room', 'room_power_density', '设计功率密度', '空间规划', 'number', {
    unit: 'kW/机柜',
    valueRange: '4-20',
    description: '单机柜设计供电能力',
  }),
  // ---------- 资源 ----------
  std('s-res-01', 'resource', 'resource_code', '资源编码', '资产信息', 'string', {
    required: true,
    description: '资产系统中的唯一编码',
  }),
  std('s-res-02', 'resource', 'resource_name', '资源名称', '资产信息', 'string', {
    required: true,
    description: '设备 / 资源的显示名称',
  }),
  std('s-res-03', 'resource', 'resource_type', '资源类型', '设备属性', 'enum', {
    required: true,
    valueRange: '服务器|存储|网络设备|安全设备',
    description: '资源一级分类',
  }),
  std('s-res-04', 'resource', 'resource_status', '资源状态', '生命周期', 'enum', {
    required: true,
    valueRange: '在用|闲置|维修|报废',
    description: '资源当前生命周期状态',
  }),
  std('s-res-05', 'resource', 'resource_height', '设备高度', '设备属性', 'number', {
    unit: 'U',
    valueRange: '1-42',
    description: '设备占用的机柜 U 位高度',
  }),
  std('s-res-06', 'resource', 'resource_rated_power', '额定功率', '设备属性', 'number', {
    unit: 'W',
    valueRange: '50-20000',
    description: '设备铭牌额定功率',
  }),
  std('s-res-07', 'resource', 'resource_cabinet', '所属机柜', '设备属性', 'string', {
    description: '设备上架的机柜编码',
  }),
  std('s-res-08', 'resource', 'resource_owner', '责任人', '资产信息', 'string', {
    description: '资源运维责任人',
  }),
  std('s-res-09', 'resource', 'resource_start_date', '投产日期', '生命周期', 'date', {
    valueRange: 'yyyy-MM-dd',
    description: '资源正式投产日期',
  }),
  // ---------- 电源 ----------
  std('s-pwr-01', 'power', 'power_pdu_type', 'PDU 类型', '供电参数', 'enum', {
    valueRange: '基本型|计量型|监控型',
    description: '机柜 PDU 的功能类型',
  }),
  std('s-pwr-02', 'power', 'power_phase', '供电相数', '供电参数', 'enum', {
    required: true,
    valueRange: '单相|三相',
    description: '供电回路相数',
  }),
  std('s-pwr-03', 'power', 'power_voltage', '额定电压', '供电参数', 'number', {
    unit: 'V',
    required: true,
    valueRange: '220|380',
    description: '设备额定输入电压',
  }),
  std('s-pwr-04', 'power', 'power_current', '额定电流', '供电参数', 'number', {
    unit: 'A',
    valueRange: '10-63',
    description: '回路额定电流',
  }),
  std('s-pwr-05', 'power', 'power_factor', '功率因数', '供电参数', 'number', {
    valueRange: '0.8-1',
    description: '设备功率因数，用于容量核算',
  }),
  std('s-pwr-06', 'power', 'power_ups_mode', 'UPS 运行模式', 'UPS', 'enum', {
    valueRange: '在线式|后备式|在线互动式',
    description: 'UPS 工作模式',
  }),
  std('s-pwr-07', 'power', 'power_battery_backup', '后备时间', '电池', 'number', {
    unit: 'min',
    valueRange: '15-120',
    description: '满载情况下的电池后备时长',
  }),
  std('s-pwr-08', 'power', 'power_circuit_no', '回路编号', '供电参数', 'string', {
    description: '配电柜回路编号，如 A-01',
  }),
  // ---------- 网络 ----------
  std('s-net-01', 'network', 'network_ipv4_segment', 'IPv4 网段', 'IP 与 VLAN', 'string', {
    required: true,
    valueRange: 'CIDR',
    description: '如 10.10.0.0/24',
  }),
  std('s-net-02', 'network', 'network_gateway', '网关地址', 'IP 与 VLAN', 'string', {
    description: '网段默认网关',
  }),
  std('s-net-03', 'network', 'network_vlan_id', 'VLAN ID', 'IP 与 VLAN', 'number', {
    required: true,
    valueRange: '1-4094',
    description: 'VLAN 标识，全局唯一',
  }),
  std('s-net-04', 'network', 'network_bandwidth', '链路带宽', '链路', 'number', {
    unit: 'Mbps',
    valueRange: '1000|10000|40000|100000',
    description: '上联链路带宽规格',
  }),
  std('s-net-05', 'network', 'network_media', '传输介质', '链路', 'enum', {
    valueRange: '光纤|双绞线|同轴',
    description: '链路物理介质类型',
  }),
  std('s-net-06', 'network', 'network_port_type', '端口类型', '端口', 'enum', {
    valueRange: '电口|光口',
    description: '设备端口物理类型',
  }),
  std('s-net-07', 'network', 'network_layer', '网络层级', '链路', 'enum', {
    required: true,
    valueRange: '核心层|汇聚层|接入层',
    description: '设备所处的网络层级',
  }),
  std('s-net-08', 'network', 'network_qos_priority', 'QoS 优先级', '端口', 'enum', {
    valueRange: '高|中|低',
    description: '端口 QoS 调度优先级',
  }),
];

// ============================================================
// Phase 3 · 标准管理默认数据
// ============================================================

/** 默认 SLA 策略（响应 / 解决时限） */
export const DEFAULT_SLA_POLICIES: SlaPolicy[] = [
  { id: 'sla-p1', name: 'P1 紧急', priority: 1, responseMinutes: 15, resolveMinutes: 120, warnPercent: 25, enabled: true },
  { id: 'sla-p2', name: 'P2 高', priority: 2, responseMinutes: 30, resolveMinutes: 240, warnPercent: 25, enabled: true },
  { id: 'sla-p3', name: 'P3 中', priority: 3, responseMinutes: 60, resolveMinutes: 480, warnPercent: 25, enabled: true },
  { id: 'sla-p4', name: 'P4 低', priority: 4, responseMinutes: 240, resolveMinutes: 1440, warnPercent: 25, enabled: true },
  { id: 'sla-p5', name: 'P5 计划', priority: 5, responseMinutes: 480, resolveMinutes: 2880, warnPercent: 25, enabled: true },
];

/** 默认服务目录（创建工单时自动带出类型 / 班组 / 优先级） */
export const DEFAULT_CATALOGS: ServiceCatalogItem[] = [
  {
    id: 'cat-rack',
    category: '机房基础设施服务',
    ticketType: 'change',
    defaultTeam: '机房运维组',
    slaPolicyId: 'sla-p3',
    impact: 3,
    urgency: 3,
    description: '机柜上架、搬迁、布线等基础设施变更',
    enabled: true,
    sort: 1,
  },
  {
    id: 'cat-ups',
    category: '配电 UPS 服务',
    ticketType: 'incident',
    defaultTeam: '配电运维组',
    slaPolicyId: 'sla-p1',
    impact: 1,
    urgency: 1,
    description: 'UPS 告警、断电、配电异常报修',
    enabled: true,
    sort: 2,
  },
  {
    id: 'cat-hvac',
    category: '空调制冷服务',
    ticketType: 'incident',
    defaultTeam: '暖通运维组',
    slaPolicyId: 'sla-p2',
    impact: 2,
    urgency: 2,
    description: '空调停机、温度异常、漏水告警',
    enabled: true,
    sort: 3,
  },
  {
    id: 'cat-network',
    category: '网络交换服务',
    ticketType: 'incident',
    defaultTeam: '网络运维组',
    slaPolicyId: 'sla-p2',
    impact: 2,
    urgency: 2,
    description: '交换机 / 路由器端口故障与网络中断',
    enabled: true,
    sort: 4,
  },
  {
    id: 'cat-u',
    category: '机柜 U 位资源服务',
    ticketType: 'service_request',
    defaultTeam: '机房运维组',
    slaPolicyId: 'sla-p4',
    impact: 4,
    urgency: 3,
    description: 'U 位资源申请与机柜空间调整',
    enabled: true,
    sort: 5,
  },
  {
    id: 'cat-patrol',
    category: '机房安全服务',
    ticketType: 'service_request',
    defaultTeam: '安全巡检组',
    slaPolicyId: 'sla-p4',
    impact: 4,
    urgency: 4,
    description: '定期巡检预约与安全评估',
    enabled: true,
    sort: 6,
  },
];

/** 默认变更窗口 */
export const DEFAULT_CHANGE_WINDOWS: ChangeWindow[] = [
  {
    id: 'win-daily',
    name: '工作日夜间窗口',
    weekdays: [1, 2, 3, 4, 5],
    startTime: '00:00',
    endTime: '06:00',
    roomIds: [],
    freeze: false,
    enabled: true,
  },
  {
    id: 'win-weekend',
    name: '周末维护窗口',
    weekdays: [0, 6],
    startTime: '22:00',
    endTime: '23:59',
    roomIds: ['dc-001'],
    freeze: false,
    enabled: true,
  },
  {
    id: 'win-freeze',
    name: '季度结算冻结期',
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    startTime: '00:00',
    endTime: '23:59',
    roomIds: [],
    freeze: true,
    enabled: false,
  },
];

/** 默认工单模板 */
export const DEFAULT_TICKET_TEMPLATES: TicketTemplate[] = [
  {
    id: 'tpl-incident',
    name: '设备故障处理',
    ticketType: 'incident',
    titleTemplate: '【故障】{设备名称} {故障现象}',
    descriptionTemplate: '现象：\n影响范围：\n已采取措施：',
    ciBindings: [],
    slaPolicyId: 'sla-p2',
    enabled: true,
  },
  {
    id: 'tpl-change',
    name: '设备上架变更',
    ticketType: 'change',
    titleTemplate: '【变更】{机房} {机柜} 设备上架',
    descriptionTemplate: '变更内容：\n实施步骤：\n回滚方案：',
    ciBindings: [],
    slaPolicyId: 'sla-p3',
    enabled: true,
  },
  {
    id: 'tpl-request',
    name: 'U 位资源申请',
    ticketType: 'service_request',
    titleTemplate: '【申请】{机房} U 位资源申请',
    descriptionTemplate: '申请数量：\n使用用途：\n期望完成时间：',
    ciBindings: [],
    slaPolicyId: 'sla-p4',
    enabled: true,
  },
];

/** 演示审计日志 */
export const DEFAULT_AUDIT_LOGS: AuditLog[] = [
  {
    id: 'audit-demo-1',
    time: '2026-11-14T09:20:00.000Z',
    operator: 'admin',
    action: 'login',
    targetType: 'session',
    targetId: 'admin',
    detail: '管理员登录系统',
  },
  {
    id: 'audit-demo-2',
    time: '2026-11-14T09:32:00.000Z',
    operator: 'admin',
    action: 'export',
    targetType: 'audit',
    targetId: '2026-11',
    detail: '导出 2026-11 审计日志（CSV）',
  },
];
