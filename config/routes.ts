/**
 * @name umi 的路由配置
 * @description 只支持 path,component,routes,redirect,wrappers,name,icon 的配置
 * @param path  path 只支持两种占位符配置，第一种是动态参数 :id 的形式，第二种是 * 通配符，通配符只能出现路由字符串的最后。
 * @param component 配置 location 和 path 匹配后用于渲染的 React 组件路径。可以是绝对路径，也可以是相对路径，如果是相对路径，会从 src/pages 开始找起。
 * @param routes 配置子路由，通常在需要为多个路径增加 layout 组件时使用。
 * @param redirect 配置路由跳转
 * @param wrappers 配置路由组件的包装组件，通过包装组件可以为当前的路由组件组合进更多的功能。 比如，可以用于路由级别的权限校验
 * @param name 配置路由的标题，默认读取国际化文件 menu.ts 中 menu.xxxx 的值，如配置 name 为 login，则读取 menu.ts 中 menu.login 的取值作为标题
 * @param icon 配置路由的图标，取值参考 https://ant.design/components/icon-cn， 注意去除风格后缀和大小写，如想要配置图标为 <StepBackwardOutlined /> 则取值应为 stepBackward 或 StepBackward，如想要配置图标为 <UserOutlined /> 则取值应为 user 或者 User
 * @doc https://umijs.org/docs/guides/routes
 */
export default [
  {
    path: '/user',
    layout: false,
    routes: [
      {
        name: 'login',
        path: '/user/login',
        component: './user/login',
      },
    ],
  },
  {
    path: '/dashboard',
    name: 'dashboard',
    icon: 'dashboard',
    component: './Dashboard',
  },
  {
    path: '/datacenter3d',
    name: 'datacenter3d',
    icon: 'appstore',
    component: './Datacenter3D',
  },
  {
    path: '/resource-tree',
    name: 'resource-tree',
    icon: 'apartment',
    component: './ResourceTree',
  },
  {
    path: '/layout',
    name: 'layout',
    icon: 'layout',
    component: './DatacenterLayout',
  },
  {
    path: '/cabinet3d',
    name: 'cabinet3d',
    icon: 'appstore',
    component: './Cabinet3D',
    hideInMenu: true,
  },
  {
    path: '/idc',
    name: 'idc',
    icon: 'cluster',
    routes: [
      {
        path: '/idc',
        redirect: '/idc/datacenter',
      },
      {
        path: '/idc/datacenter',
        name: 'datacenter',
        component: './Datacenter',
      },
      {
        path: '/idc/cabinet',
        name: 'cabinet',
        component: './Cabinet',
      },
      {
        path: '/idc/device',
        name: 'device',
        component: './Device',
      },
      {
        path: '/idc/template',
        name: 'template',
        component: './DeviceTemplate',
      },
      {
        path: '/idc/pdu',
        name: 'pdu',
        component: './PDU',
      },
    ],
  },
  {
    path: '/power',
    name: 'power',
    icon: 'thunderbolt',
    access: 'canPower',
    routes: [
      {
        path: '/power',
        redirect: '/power/overview',
      },
      {
        name: 'monitor',
        key: 'power-monitor',
        path: '/power',
        routes: [
          {
            path: '/power/overview',
            name: 'overview',
            component: './Power/Overview',
          },
          {
            path: '/power/topology',
            name: 'topology',
            component: './Power/Topology',
          },
          {
            path: '/power/acinput',
            name: 'acinput',
            component: './Power/AcInput',
          },
          {
            path: '/power/dist',
            name: 'dist',
            component: './Power/Dist',
          },
          {
            path: '/power/ups',
            name: 'ups',
            component: './Power/Ups',
          },
          {
            path: '/power/battery',
            name: 'battery',
            component: './Power/Battery',
          },
          {
            path: '/power/pdu',
            name: 'pdu',
            component: './Power/Pdu',
          },
          {
            path: '/power/gen',
            name: 'gen',
            component: './Power/Gen',
          },
          {
            path: '/power/spd',
            name: 'spd',
            component: './Power/Spd',
          },
        ],
      },
      {
        name: 'analytics',
        key: 'power-analytics',
        path: '/power',
        routes: [
          {
            path: '/power/analysis',
            name: 'analysis',
            component: './Power/Analysis',
          },
        ],
      },
      {
        name: 'loop',
        key: 'power-loop',
        path: '/power',
        routes: [
          {
            path: '/power/alert',
            name: 'alert',
            component: './Power/Alert',
          },
          {
            path: '/power/control',
            name: 'control',
            component: './Power/Control',
          },
          {
            path: '/power/audit',
            name: 'audit',
            component: './Power/Audit',
          },
        ],
      },
    ],
  },
  {
    path: '/network',
    name: 'network',
    icon: 'api',
    routes: [
      {
        path: '/network',
        redirect: '/network/connection',
      },
      {
        path: '/network/connection',
        name: 'connection',
        component: './Connection',
      },
      {
        path: '/network/port',
        name: 'port',
        component: './Port',
      },
      {
        path: '/network/topology',
        name: 'topology',
        component: './Topology',
      },
    ],
  },
  {
    path: '/monitor',
    name: 'monitor',
    icon: 'monitor',
    hideInMenu: true,
    routes: [
      {
        path: '/monitor',
        redirect: '/ops/overview',
      },
      {
        path: '/monitor/environment',
        name: 'environment',
        redirect: '/ops/donghuan',
      },
      {
        path: '/monitor/alert',
        name: 'alert',
        redirect: '/ops/alert',
      },
      {
        path: '/monitor/alert/rules',
        name: 'alert.rules',
        redirect: '/ops/alert/rules',
      },
      {
        path: '/monitor/alert/history',
        name: 'alert.history',
        redirect: '/ops/alert/history',
      },
    ],
  },

  {
    path: '/ops',
    name: 'ops',
    icon: 'cluster',
    access: 'canOps',
    routes: [
      {
        path: '/ops',
        redirect: '/ops/overview',
      },
      {
        path: '/ops/overview',
        name: 'overview',
        component: './Ops/Overview',
      },
      {
        path: '/ops/collect',
        name: 'collect',
        component: './Ops/Collect',
      },
      {
        path: '/ops/alert',
        name: 'alert',
        component: './AlertCenter',
      },
      {
        path: '/ops/alert/rules',
        name: 'alert.rules',
        component: './AlertCenter/AlertRules',
        hideInMenu: true,
      },
      {
        path: '/ops/alert/history',
        name: 'alert.history',
        component: './AlertCenter/AlertHistory',
        hideInMenu: true,
      },
      {
        path: '/ops/device',
        name: 'device',
        component: './Ops/Device',
      },
      {
        path: '/ops/donghuan',
        name: 'donghuan',
        component: './Environment',
      },
      {
        path: '/ops/storage',
        name: 'storage',
        component: './Ops/Storage',
      },
      {
        path: '/ops/network',
        name: 'network',
        component: './Ops/Network',
      },
      {
        path: '/ops/security',
        name: 'security',
        component: './Ops/Security',
      },
      {
        path: '/ops/compute',
        name: 'compute',
        component: './Ops/Compute',
      },
      {
        path: '/ops/topology',
        name: 'topology',
        component: './Ops/Topology',
      },
      {
        path: '/ops/report',
        name: 'report',
        component: './Ops/Report',
      },
      {
        path: '/ops/scene',
        name: 'scene',
        component: './Ops/Scene',
      },
      {
        path: '/ops/model',
        name: 'model',
        component: './Ops/Model',
      },
      {
        path: '/ops/knowledge',
        name: 'knowledge',
        component: './Ops/Knowledge',
      },
      {
        path: '/ops/perception',
        name: 'perception',
        component: './Ops/Perception',
      },
      {
        path: '/ops/diagnosis',
        name: 'diagnosis',
        component: './Ops/Diagnosis',
      },
      {
        path: '/ops/decision',
        name: 'decision',
        component: './Ops/Decision',
      },
      {
        path: '/ops/adaptive',
        name: 'adaptive',
        component: './Ops/Adaptive',
      },
    ],
  },

  {
    path: '/workorder',
    name: 'workorder',
    icon: 'profile',
    routes: [
      {
        path: '/workorder',
        redirect: '/workorder/list',
      },
      {
        path: '/workorder/list',
        name: 'list',
        component: './WorkOrder/List',
      },
      {
        path: '/workorder/kanban',
        name: 'kanban',
        component: './WorkOrder/Kanban',
      },
      {
        path: '/workorder/stats',
        name: 'stats',
        component: './WorkOrder/Stats',
      },
      {
        path: '/workorder/create',
        name: 'create',
        component: './WorkOrder/Create',
        access: 'canCreateWorkOrder',
        hideInMenu: true,
      },
      {
        path: '/workorder/detail/:itopKey',
        name: 'detail',
        component: './WorkOrder/Detail',
        hideInMenu: true,
      },
    ],
  },

  {
    path: '/admin',
    name: 'admin',
    icon: 'setting',
    access: 'canAdmin',
    routes: [
      {
        path: '/admin',
        redirect: '/admin/rbac/user',
      },
      {
        path: '/admin/rbac/user',
        name: 'user',
        component: './Admin/RBAC/UserList',
      },
      {
        path: '/admin/rbac/role',
        name: 'role',
        component: './Admin/RBAC/RoleList',
      },
      {
        path: '/admin/rbac/menu',
        name: 'menu',
        component: './Admin/RBAC/MenuList',
      },
      {
        path: '/admin/rbac/permission',
        name: 'permission',
        component: './Admin/RBAC/PermissionList',
      },
      {
        path: '/admin/data/sync',
        name: 'sync',
        component: './Admin/Data/AssetSyncLog',
      },
      {
        path: '/admin/data/monitor',
        name: 'monitor',
        component: './Admin/Data/SystemMonitor',
      },
      {
        path: '/admin/standard/catalog',
        name: 'catalog',
        component: './Admin/Standard/ServiceCatalog',
      },
      {
        path: '/admin/standard/sla',
        name: 'sla',
        component: './Admin/Standard/SlaPolicy',
      },
      {
        path: '/admin/standard/window',
        name: 'window',
        component: './Admin/Standard/ChangeWindow',
      },
      {
        path: '/admin/standard/template',
        name: 'template',
        component: './Admin/Standard/TicketTemplate',
      },
      {
        path: '/admin/compliance/audit',
        name: 'audit',
        component: './Admin/Compliance/AuditLog',
      },
      {
        path: '/admin/compliance/export',
        name: 'export',
        component: './Admin/Compliance/AuditExport',
      },
      {
        path: '/admin/compliance/report',
        name: 'report',
        component: './Admin/Compliance/ComplianceReport',
      },
      {
        path: '/admin/system/settings',
        name: 'settings',
        component: './Admin/System/Settings',
      },
      {
        path: '/admin/system/notification',
        name: 'notification',
        component: './Admin/System/Notification',
      },
      {
        path: '/admin/auth/profile',
        name: 'profile',
        component: './Admin/Auth/Profile',
      },
      {
        path: '/admin/system/dependency',
        name: 'dependency',
        component: './Admin/System/DependencyAudit',
      },
    ],
  },

  {
    path: '/governance',
    name: 'governance',
    icon: 'database',
    access: 'canAdmin',
    routes: [
      {
        path: '/governance',
        redirect: '/governance/overview',
      },
      {
        path: '/governance/overview',
        name: 'overview',
        icon: 'dashboard',
        component: './Admin/Governance/GovernanceOverview',
      },
      {
        path: '/governance/system',
        name: 'system',
        icon: 'safety',
        routes: [
          { path: '/governance/system', redirect: '/governance/system/asset-catalog' },
          {
            path: '/governance/system/asset-catalog',
            name: 'assetCatalog',
            component: './Admin/Governance/SystemAssetCatalog',
          },
          {
            path: '/governance/system/service-catalog',
            name: 'serviceCatalog',
            component: './Admin/Governance/SystemServiceCatalog',
          },
          {
            path: '/governance/system/classification',
            name: 'classification',
            component: './Admin/Governance/SystemClassification',
          },
          {
            path: '/governance/system/lifecycle',
            name: 'lifecycle',
            component: './Admin/Governance/SystemLifecycle',
          },
          {
            path: '/governance/system/quality-owner',
            name: 'qualityOwner',
            component: './Admin/Governance/SystemQualityOwner',
          },
        ],
      },
      {
        path: '/governance/standard',
        name: 'standard',
        icon: 'book',
        routes: [
          {
            path: '/governance/standard',
            redirect: '/governance/standard/dict',
          },
          {
            path: '/governance/standard/dict',
            name: 'dict',
            component: './Admin/Governance/StandardDict',
          },
          {
            path: '/governance/standard/coding',
            name: 'coding',
            component: './Admin/Governance/StandardCoding',
          },
          {
            path: '/governance/standard/domain',
            name: 'domain',
            component: './Admin/Governance/StandardDomain',
          },
          {
            path: '/governance/standard/rules',
            name: 'rules',
            component: './Admin/Governance/StandardRules',
          },
        ],
      },
      {
        path: '/governance/modeling',
        name: 'modeling',
        icon: 'cluster',
        routes: [
          {
            path: '/governance/modeling',
            redirect: '/governance/modeling/entity',
          },
          {
            path: '/governance/modeling/entity',
            name: 'entity',
            component: './Admin/Governance/ModelingEntity',
          },
          {
            path: '/governance/modeling/relation',
            name: 'relation',
            component: './Admin/Governance/ModelingRelation',
          },
          {
            path: '/governance/modeling/mapping',
            name: 'mapping',
            component: './Admin/Governance/ModelingMapping',
          },
        ],
      },
      {
        path: '/governance/metadata',
        name: 'metadata',
        icon: 'tag',
        routes: [
          {
            path: '/governance/metadata',
            redirect: '/governance/metadata/collect',
          },
          {
            path: '/governance/metadata/collect',
            name: 'collect',
            component: './Admin/Governance/MetadataCollect',
          },
          {
            path: '/governance/metadata/registry',
            name: 'registry',
            component: './Admin/Governance/MetadataRegistry',
          },
          {
            path: '/governance/metadata/tags',
            name: 'tags',
            component: './Admin/Governance/MetadataTags',
          },
        ],
      },
      {
        path: '/governance/processing',
        name: 'processing',
        icon: 'sync',
        routes: [
          {
            path: '/governance/processing',
            redirect: '/governance/processing/collection',
          },
          {
            path: '/governance/processing/collection',
            name: 'collection',
            component: './Admin/Governance/MetadataCollect',
          },
          {
            path: '/governance/processing/cleansing',
            name: 'cleansing',
            component: './Admin/Governance/ProcessingCleansing',
          },
          {
            path: '/governance/processing/quality',
            name: 'quality',
            component: './Admin/Governance/ProcessingQuality',
          },
          {
            path: '/governance/processing/lineage',
            name: 'lineage',
            component: './Admin/Governance/ProcessingLineage',
          },
        ],
      },
      {
        path: '/governance/service',
        name: 'service',
        icon: 'appstore',
        routes: [
          { path: '/governance/service', redirect: '/governance/service/map' },
          {
            path: '/governance/service/map',
            name: 'map',
            component: './Admin/Governance/ServiceMap',
          },
          {
            path: '/governance/service/ledger',
            name: 'ledger',
            component: './Admin/Governance/ServiceLedger',
          },
        ],
      },
      {
        path: '/governance/audit',
        name: 'audit',
        icon: 'audit',
        routes: [
          { path: '/governance/audit', redirect: '/governance/audit/change' },
          {
            path: '/governance/audit/change',
            name: 'change',
            component: './Admin/Governance/AuditChange',
          },
          {
            path: '/governance/audit/permissions',
            name: 'permissions',
            component: './Admin/Governance/AuditPermissions',
          },
        ],
      },
    ],
  },

  {
    path: '/algorithm',
    name: 'algorithm',
    icon: 'cluster',
    access: 'canAlgo',
    routes: [
      {
        path: '/algorithm',
        redirect: '/algorithm/overview',
      },
      {
        path: '/algorithm/overview',
        name: 'overview',
        icon: 'dashboard',
        component: './Algorithm/Overview',
      },
      {
        path: '/algorithm/asset',
        name: 'asset',
        icon: 'table',
        component: './Algorithm/Asset',
      },
      {
        path: '/algorithm/package',
        name: 'package',
        icon: 'appstore',
        component: './Algorithm/Package',
      },
      {
        path: '/algorithm/gate',
        name: 'gate',
        icon: 'safety',
        component: './Algorithm/Gate',
      },
      {
        path: '/algorithm/approval',
        name: 'approval',
        icon: 'audit',
        component: './Algorithm/Approval',
      },
      {
        path: '/algorithm/release',
        name: 'release',
        icon: 'upload',
        component: './Algorithm/Release',
      },
      {
        path: '/algorithm/catalog',
        name: 'catalog',
        icon: 'appstore',
        component: './Algorithm/Catalog',
      },
      {
        path: '/algorithm/explain',
        name: 'explain',
        icon: 'bulb',
        component: './Algorithm/Explain',
      },
      {
        path: '/algorithm/evaluate',
        name: 'evaluate',
        icon: 'lineChart',
        component: './Algorithm/Evaluate',
      },
      {
        path: '/algorithm/audit',
        name: 'audit',
        icon: 'audit',
        component: './Algorithm/Audit',
      },
    ],
  },

  {
    path: '/tech',
    name: 'tech',
    icon: 'safety',
    access: 'canTech',
    routes: [
      {
        path: '/tech',
        redirect: '/tech/overview',
      },
      {
        path: '/tech/overview',
        name: 'overview',
        icon: 'dashboard',
        component: './Tech/Overview',
      },
      {
        path: '/tech/asset',
        name: 'asset',
        icon: 'table',
        component: './Tech/Asset',
      },
      {
        path: '/tech/admission',
        name: 'admission',
        icon: 'safety',
        component: './Tech/Admission',
      },
      {
        path: '/tech/gate-rule',
        name: 'gateRule',
        icon: 'safety-certificate',
        component: './Tech/GateRule',
      },
      {
        path: '/tech/baseline',
        name: 'baseline',
        icon: 'setting',
        component: './Tech/Baseline',
      },
      {
        path: '/tech/supply-chain',
        name: 'supplyChain',
        icon: 'cluster',
        component: './Tech/SupplyChain',
      },
      {
        path: '/tech/xinchuang',
        name: 'xinchuang',
        icon: 'appstore',
        component: './Tech/Xinchuang',
      },
      {
        path: '/tech/audit',
        name: 'audit',
        icon: 'audit',
        component: './Tech/Audit',
      },
    ],
  },

  {
    path: '/agent',
    name: 'agent',
    icon: 'robot',
    access: 'canAgent',
    routes: [
      {
        path: '/agent',
        redirect: '/agent/overview',
      },
      {
        path: '/agent/overview',
        name: 'overview',
        icon: 'dashboard',
        component: './Agent/Overview',
      },
      {
        path: '/agent/chat',
        name: 'chatDialog',
        icon: 'wechat',
        access: 'canAgent',
        component: './Agent/ChatDialog',
      },
      {
        path: '/agent/orchestration',
        name: 'orchestration',
        icon: 'apartment',
        component: './Agent/Orchestration',
      },
      {
        path: '/agent/security',
        name: 'security',
        icon: 'safety-certificate',
        component: './Agent/Security',
      },
      {
        path: '/agent/training',
        name: 'training',
        icon: 'read',
        access: 'canAgentTrainingLearn',
        component: './Agent/Training',
      },
      {
        path: '/agent/training/play/:sessionNo',
        name: 'trainingPlay',
        access: 'canAgentTrainingLearn',
        hideInMenu: true,
        component: './Agent/Training/Play',
      },
      {
        path: '/agent/training/score/:sessionNo',
        name: 'trainingScore',
        access: 'canAgentTrainingLearn',
        hideInMenu: true,
        component: './Agent/Training/Score',
      },
      {
        path: '/agent/training/admin',
        name: 'trainingAdmin',
        icon: 'setting',
        access: 'canAgentTrainingAuthor',
        component: './Agent/Training/Admin',
      },
    ],
  },

  {
    path: '/403',
    layout: false,
    component: './403',
  },
  {
    path: '/',
    redirect: '/dashboard',
  },
  {
    path: '*',
    layout: false,
    component: './404',
  },
];
