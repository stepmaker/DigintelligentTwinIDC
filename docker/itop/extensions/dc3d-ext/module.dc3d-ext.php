<?php
/**
 * DC3D 自定义扩展字段
 *
 * 为 iTop 原生类补充 3D 数字孪生机房所需的对接字段：
 * - Rack / Server / NetworkDevice：与 3D 场景对象的映射标识
 * - Incident：关联告警 ID
 * - Change：变更风险等级与回滚方案
 */
SetupWebPage::AddModule(
    __FILE__, // Path to the current file
    'dc3d-ext/1.0.0',
    [
        // Identification
        'label' => 'DC3D 扩展字段',
        'category' => 'business',

        // Setup
        'dependencies' => [
            'itop-config-mgmt/3.3.0',
            'itop-datacenter-mgmt/3.3.0',
            'itop-tickets/3.3.0',
            'itop-incident-mgmt-itil/3.3.0',
            'itop-change-mgmt/3.3.0',
        ],
        'mandatory' => false,
        'visible' => true,

        // Components
        // datamodel.dc3d-ext.xml 由 setup 编译步骤自动编译
        'datamodel' => [],
        'webservice' => [],
        'data.struct' => [],
        'data.sample' => [],

        // Documentation
        'doc.manual_setup' => '',
        'doc.more_information' => '',

        // Default settings
        'settings' => [],
    ]
);
