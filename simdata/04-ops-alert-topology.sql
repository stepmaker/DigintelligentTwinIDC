-- ============================================================================
-- 04 智慧运维模块：告警、拓扑与设备状态仿真数据
-- 目标库：itop_ops
-- 依赖：server/ops/sql/001_init.sql、018_power_module.sql 已执行
-- 约定：
--   1. INSERT IGNORE / ON DUPLICATE KEY UPDATE，幂等；
--   2. DATETIME 字段统一用 NOW() 或 DATE_SUB(NOW(), INTERVAL N ...)；
--   3. fingerprint / link_key 用占位 CHAR(64)；
--   4. 资产编码前缀 SIM- 与 ACC10- 区分，支持并存。
-- ============================================================================
SET NAMES utf8mb4;

-- ---------------------------------------------------------------------------
-- 0. 通知渠道（4 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_notify_channel
  (channel_code, channel_name, channel_type, config_json, credential_ref, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('SIM-DINGTALK-PRI',  '钉钉主通道', 'dingtalk',
   JSON_OBJECT('webhook','https://oapi.dingtalk.com/robot/send?access_token=SIMPRI','secret','SEC-SIM-PRI'),
   'SIM-CRED-DING-PRI', 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-DINGTALK-BK',   '钉钉备通道', 'dingtalk',
   JSON_OBJECT('webhook','https://oapi.dingtalk.com/robot/send?access_token=SIMBK','secret','SEC-SIM-BK'),
   'SIM-CRED-DING-BK',  1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-EMAIL-PRI',     '邮件主通道', 'email',
   JSON_OBJECT('host','smtp.sim.local','port',465,'from','ops@sim.local'),
   'SIM-CRED-SMTP-PRI', 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-EMAIL-BK',      '邮件备通道', 'email',
   JSON_OBJECT('host','smtp-bk.sim.local','port',465,'from','ops@sim.local'),
   'SIM-CRED-SMTP-BK',  1, NOW(), NOW(), 'simdata', 'simdata', 0);

-- ---------------------------------------------------------------------------
-- 1. 凭据（20 条，cipher_text / iv 占位，测试不做 AES 加密）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_credential
  (credential_ref, credential_type, cipher_text, iv, key_version, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('SIM-CRED-DING-PRI', 'http',    CONCAT('PLACEHOLDER-', 'dkc-pri-pwd'), 'IV-PRI-DING-01', 1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-DING-BK',  'http',    CONCAT('PLACEHOLDER-', 'dkc-bk-pwd'),  'IV-BK-DING-01',  1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-SMTP-PRI', 'http',    CONCAT('PLACEHOLDER-', 'smtp-pri'),    'IV-PRI-SMTP-01', 1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-SMTP-BK',  'http',    CONCAT('PLACEHOLDER-', 'smtp-bk'),     'IV-BK-SMTP-01',   1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-SNMP-V2C', 'snmp',    CONCAT('PLACEHOLDER-', 'public'),      'IV-SNMP-01',      1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-SNMP-ADM', 'snmp',    CONCAT('PLACEHOLDER-', 'sim-adm'),     'IV-SNMP-ADM-01',  1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-SSH-ROT',  'ssh',     CONCAT('PLACEHOLDER-', 'rot-key'),     'IV-SSH-ROT-01',   1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-SSH-OPS',  'ssh',     CONCAT('PLACEHOLDER-', 'ops-key'),     'IV-SSH-OPS-01',   1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-MODBUS-A', 'modbus',  CONCAT('PLACEHOLDER-', 'mb-a-secret'), 'IV-MB-A-01',      1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-MODBUS-B', 'modbus',  CONCAT('PLACEHOLDER-', 'mb-b-secret'), 'IV-MB-B-01',      1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-HTTP-API', 'http',    CONCAT('PLACEHOLDER-', 'api-token'),   'IV-HTTP-API-01',  1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-WAF-ADM',  'http',    CONCAT('PLACEHOLDER-', 'waf-pwd'),     'IV-WAF-ADM-01',   1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-IDS-ADM',  'http',    CONCAT('PLACEHOLDER-', 'ids-pwd'),     'IV-IDS-ADM-01',   1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-BASTION',  'ssh',     CONCAT('PLACEHOLDER-', 'bastion-key'), 'IV-BASTION-01',   1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-FW-PRI',   'snmp',    CONCAT('PLACEHOLDER-', 'fw-pri-com'),  'IV-FW-PRI-01',    1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-FW-BK',    'snmp',    CONCAT('PLACEHOLDER-', 'fw-bk-com'),   'IV-FW-BK-01',     1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-HW-STO',   'http',    CONCAT('PLACEHOLDER-', 'hw-sto-key'),  'IV-HW-STO-01',    1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-EMC-STO',  'http',    CONCAT('PLACEHOLDER-', 'emc-sto-key'), 'IV-EMC-STO-01',   1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-INSPUR',   'http',    CONCAT('PLACEHOLDER-', 'inspur-key'),  'IV-INSPUR-01',    1, 1, NOW(), NOW(), 'simdata', 'simdata', 0),
  ('SIM-CRED-GPU-ADM',  'ssh',     CONCAT('PLACEHOLDER-', 'gpu-adm'),     'IV-GPU-01',       1, 1, NOW(), NOW(), 'simdata', 'simdata', 0);

-- 占位符替换：SQLite/MySQL 通用，避免真实加密
UPDATE ops_credential SET cipher_text = CONCAT('ENC-', credential_ref, '-', LEFT(MD5(credential_ref),16)),
                            iv = CONCAT('IV-', credential_ref, '-', LEFT(MD5(credential_ref),16))
WHERE cipher_text LIKE 'PLACEHOLDER%' AND deleted = 0;
-- ---------------------------------------------------------------------------
-- 2. 资产投影 ops_asset_ref
--    2 机房 × 15 机柜 = 30 机柜
--    设备类型：server 120 / network 20 / storage 10 / security 10 / donghuan 20 / compute 20 / power 8
-- ---------------------------------------------------------------------------

-- 2.1 机房（2）
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
VALUES
  ('SIM-DC-BJ01', 'DC-SIMBJ01', '仿真机房-北京一号', 'datacenter', NULL, 'datacenter',
   'DC-SIMBJ01', NULL, 'active', NOW(), NOW(), NOW(), 0),
  ('SIM-DC-SH01', 'DC-SIMSH01', '仿真机房-上海一号', 'datacenter', NULL, 'datacenter',
   'DC-SIMSH01', NULL, 'active', NOW(), NOW(), NOW(), 0);

-- 2.2 机柜（每机房 15）
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
(SELECT
  CONCAT('SIM-CAB-', d.code, '-', LPAD(n,2,'0')),
  CONCAT('CAB-SIM', d.code, LPAD(n,2,'0')),
  CONCAT('仿真机柜-', d.city, '-', LPAD(n,2,'0')),
  'cabinet', NULL, 'cabinet', d.dc_code,
  CONCAT('CAB-SIM', d.code, LPAD(n,2,'0')),
  IF(MOD(n,7)=0, 'maintenance','normal'), NOW(), NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city, 'DC-SIMBJ01' AS dc_code
   UNION ALL SELECT 'SH01', '上海一号', 'DC-SIMSH01') d
CROSS JOIN
  (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
   SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
   SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
   SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums);

-- 2.3 服务器（每机房 60，共 120）
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
(SELECT
  CONCAT('SIM-SRV-', d.code, '-', LPAD(n,3,'0')),
  CONCAT('SRV-SIM', d.code, LPAD(n,3,'0')),
  CONCAT('服务器-', d.city, '-', LPAD(n,3,'0')),
  'device', 'Server', 'device', d.dc_code,
  CONCAT('CAB-SIM', d.code, LPAD(1 + FLOOR((n-1)/4),2,'0')),
  IF(MOD(n,23)=0, 'degraded','in_use'), NOW(), NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city, 'DC-SIMBJ01' AS dc_code
   UNION ALL SELECT 'SH01', '上海一号', 'DC-SIMSH01') d
CROSS JOIN
  (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
   SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
   SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
   SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16 UNION ALL
   SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20 UNION ALL
   SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24 UNION ALL
   SELECT 25 UNION ALL SELECT 26 UNION ALL SELECT 27 UNION ALL SELECT 28 UNION ALL
   SELECT 29 UNION ALL SELECT 30 UNION ALL SELECT 31 UNION ALL SELECT 32 UNION ALL
   SELECT 33 UNION ALL SELECT 34 UNION ALL SELECT 35 UNION ALL SELECT 36 UNION ALL
   SELECT 37 UNION ALL SELECT 38 UNION ALL SELECT 39 UNION ALL SELECT 40 UNION ALL
   SELECT 41 UNION ALL SELECT 42 UNION ALL SELECT 43 UNION ALL SELECT 44 UNION ALL
   SELECT 45 UNION ALL SELECT 46 UNION ALL SELECT 47 UNION ALL SELECT 48 UNION ALL
   SELECT 49 UNION ALL SELECT 50 UNION ALL SELECT 51 UNION ALL SELECT 52 UNION ALL
   SELECT 53 UNION ALL SELECT 54 UNION ALL SELECT 55 UNION ALL SELECT 56 UNION ALL
   SELECT 57 UNION ALL SELECT 58 UNION ALL SELECT 59 UNION ALL SELECT 60) nums);

-- 2.4 网络设备：交换机 12 + 路由器 4 + 防火墙 4 = 20
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
VALUES
  ('SIM-NET-SW-BJ01-01',  'NET-SW-BJ01-01',  '核心交换机-BJ01-A', 'device', 'NetworkDevice', 'network', 'DC-SIMBJ01', 'CAB-SIMBJ0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-BJ01-02',  'NET-SW-BJ01-02',  '核心交换机-BJ01-B', 'device', 'NetworkDevice', 'network', 'DC-SIMBJ01', 'CAB-SIMBJ0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-BJ01-03',  'NET-SW-BJ01-03',  '接入交换机-BJ01-01', 'device', 'NetworkDevice', 'network', 'DC-SIMBJ01', 'CAB-SIMBJ0103', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-BJ01-04',  'NET-SW-BJ01-04',  '接入交换机-BJ01-02', 'device', 'NetworkDevice', 'network', 'DC-SIMBJ01', 'CAB-SIMBJ0105', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-BJ01-05',  'NET-SW-BJ01-05',  '接入交换机-BJ01-03', 'device', 'NetworkDevice', 'network', 'DC-SIMBJ01', 'CAB-SIMBJ0107', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-BJ01-06',  'NET-SW-BJ01-06',  '接入交换机-BJ01-04', 'device', 'NetworkDevice', 'network', 'DC-SIMBJ01', 'CAB-SIMBJ0109', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-SH01-01',  'NET-SW-SH01-01',  '核心交换机-SH01-A', 'device', 'NetworkDevice', 'network', 'DC-SIMSH01', 'CAB-SIMSH0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-SH01-02',  'NET-SW-SH01-02',  '核心交换机-SH01-B', 'device', 'NetworkDevice', 'network', 'DC-SIMSH01', 'CAB-SIMSH0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-SH01-03',  'NET-SW-SH01-03',  '接入交换机-SH01-01', 'device', 'NetworkDevice', 'network', 'DC-SIMSH01', 'CAB-SIMSH0103', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-SH01-04',  'NET-SW-SH01-04',  '接入交换机-SH01-02', 'device', 'NetworkDevice', 'network', 'DC-SIMSH01', 'CAB-SIMSH0105', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-SH01-05',  'NET-SW-SH01-05',  '接入交换机-SH01-03', 'device', 'NetworkDevice', 'network', 'DC-SIMSH01', 'CAB-SIMSH0107', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-SW-SH01-06',  'NET-SW-SH01-06',  '接入交换机-SH01-04', 'device', 'NetworkDevice', 'network', 'DC-SIMSH01', 'CAB-SIMSH0109', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-RTR-BJ01-01', 'NET-RTR-BJ01-01', '出口路由器-BJ01-01', 'device', 'NetworkDevice', 'network', 'DC-SIMBJ01', 'CAB-SIMBJ0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-RTR-BJ01-02', 'NET-RTR-BJ01-02', '出口路由器-BJ01-02', 'device', 'NetworkDevice', 'network', 'DC-SIMBJ01', 'CAB-SIMBJ0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-RTR-SH01-01', 'NET-RTR-SH01-01', '出口路由器-SH01-01', 'device', 'NetworkDevice', 'network', 'DC-SIMSH01', 'CAB-SIMSH0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-RTR-SH01-02', 'NET-RTR-SH01-02', '出口路由器-SH01-02', 'device', 'NetworkDevice', 'network', 'DC-SIMSH01', 'CAB-SIMSH0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-FW-BJ01-01',  'NET-FW-BJ01-01',  '边界防火墙-BJ01-A', 'device', 'NetworkDevice', 'security', 'DC-SIMBJ01', 'CAB-SIMBJ0102', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-FW-BJ01-02',  'NET-FW-BJ01-02',  '边界防火墙-BJ01-B', 'device', 'NetworkDevice', 'security', 'DC-SIMBJ01', 'CAB-SIMBJ0102', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-FW-SH01-01',  'NET-FW-SH01-01',  '边界防火墙-SH01-A', 'device', 'NetworkDevice', 'security', 'DC-SIMSH01', 'CAB-SIMSH0102', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-NET-FW-SH01-02',  'NET-FW-SH01-02',  '边界防火墙-SH01-B', 'device', 'NetworkDevice', 'security', 'DC-SIMSH01', 'CAB-SIMSH0102', 'in_use', NOW(), NOW(), NOW(), 0);

-- 2.5 存储阵列（华为 OceanStor / EMC VMAX / Inspur AS5000，共 10 台）
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
VALUES
  ('SIM-STO-HW-BJ01-01',  'STO-HW-BJ01-01',  '华为 OceanStor-BJ01-A', 'device', 'StorageSystem', 'storage', 'DC-SIMBJ01', 'CAB-SIMBJ0111', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-HW-BJ01-02',  'STO-HW-BJ01-02',  '华为 OceanStor-BJ01-B', 'device', 'StorageSystem', 'storage', 'DC-SIMBJ01', 'CAB-SIMBJ0111', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-HW-SH01-01',  'STO-HW-SH01-01',  '华为 OceanStor-SH01-A', 'device', 'StorageSystem', 'storage', 'DC-SIMSH01', 'CAB-SIMSH0111', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-EMC-BJ01-01', 'STO-EMC-BJ01-01', 'EMC VMAX-BJ01-A',       'device', 'StorageSystem', 'storage', 'DC-SIMBJ01', 'CAB-SIMBJ0112', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-EMC-BJ01-02', 'STO-EMC-BJ01-02', 'EMC VMAX-BJ01-B',       'device', 'StorageSystem', 'storage', 'DC-SIMBJ01', 'CAB-SIMBJ0112', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-EMC-SH01-01', 'STO-EMC-SH01-01', 'EMC VMAX-SH01-A',       'device', 'StorageSystem', 'storage', 'DC-SIMSH01', 'CAB-SIMSH0112', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-INSP-BJ01-01','STO-INSP-BJ01-01','浪潮 AS5000-BJ01-A',   'device', 'StorageSystem', 'storage', 'DC-SIMBJ01', 'CAB-SIMBJ0113', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-INSP-SH01-01','STO-INSP-SH01-01','浪潮 AS5000-SH01-A',   'device', 'StorageSystem', 'storage', 'DC-SIMSH01', 'CAB-SIMSH0113', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-INSP-SH01-02','STO-INSP-SH01-02','浪潮 AS5000-SH01-B',   'device', 'StorageSystem', 'storage', 'DC-SIMSH01', 'CAB-SIMSH0113', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-STO-HW-SH01-02',  'STO-HW-SH01-02',  '华为 OceanStor-SH01-B', 'device', 'StorageSystem', 'storage', 'DC-SIMSH01', 'CAB-SIMSH0111', 'in_use', NOW(), NOW(), NOW(), 0);

-- 2.6 安全设备：WAF 2 + IDS 2 + 堡垒机 2 + 日志审计 4 = 10
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
VALUES
  ('SIM-SEC-WAF-BJ01',  'SEC-WAF-BJ01',  'WAF网关-BJ01',      'device', 'NetworkDevice', 'security', 'DC-SIMBJ01', 'CAB-SIMBJ0102', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-SEC-WAF-SH01',  'SEC-WAF-SH01',  'WAF网关-SH01',      'device', 'NetworkDevice', 'security', 'DC-SIMSH01', 'CAB-SIMSH0102', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-SEC-IDS-BJ01',  'SEC-IDS-BJ01',  'IDS入侵检测-BJ01',  'device', 'NetworkDevice', 'security', 'DC-SIMBJ01', 'CAB-SIMBJ0104', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-SEC-IDS-SH01',  'SEC-IDS-SH01',  'IDS入侵检测-SH01',  'device', 'NetworkDevice', 'security', 'DC-SIMSH01', 'CAB-SIMSH0104', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-SEC-BST-BJ01',  'SEC-BST-BJ01',  '堡垒机-BJ01',       'device', 'Application',   'security', 'DC-SIMBJ01', 'CAB-SIMBJ0114', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-SEC-BST-SH01',  'SEC-BST-SH01',  '堡垒机-SH01',       'device', 'Application',   'security', 'DC-SIMSH01', 'CAB-SIMSH0114', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-SEC-LOG-BJ01-1','SEC-LOG-BJ01-1','日志审计-BJ01-A',   'device', 'Application',   'security', 'DC-SIMBJ01', 'CAB-SIMBJ0115', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-SEC-LOG-BJ01-2','SEC-LOG-BJ01-2','日志审计-BJ01-B',   'device', 'Application',   'security', 'DC-SIMBJ01', 'CAB-SIMBJ0115', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-SEC-LOG-SH01-1','SEC-LOG-SH01-1','日志审计-SH01-A',   'device', 'Application',   'security', 'DC-SIMSH01', 'CAB-SIMSH0115', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-SEC-LOG-SH01-2','SEC-LOG-SH01-2','日志审计-SH01-B',   'device', 'Application',   'security', 'DC-SIMSH01', 'CAB-SIMSH0115', 'in_use', NOW(), NOW(), NOW(), 0);

-- 2.7 动环网关（每机柜 1 台，共 30）+ UPS 电源回路（选 8 个机柜）= domain_code donghuan/power
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
(SELECT
  CONCAT('SIM-DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('动环网关-', d.city, '-', LPAD(n,2,'0')),
  'device', 'NetworkDevice', 'donghuan', d.dc_code,
  CONCAT('CAB-SIM', d.code, LPAD(n,2,'0')),
  IF(MOD(n,11)=0, 'offline','in_use'), NOW(), NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city, 'DC-SIMBJ01' AS dc_code
   UNION ALL SELECT 'SH01', '上海一号', 'DC-SIMSH01') d
CROSS JOIN
  (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
   SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
   SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
   SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums);

INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
VALUES
  ('SIM-DH-UPS-BJ01-1', 'DH-UPS-BJ01-1', 'UPS电源-BJ01-主', 'device', 'PowerDevice', 'power', 'DC-SIMBJ01', 'CAB-SIMBJ0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-DH-UPS-BJ01-2', 'DH-UPS-BJ01-2', 'UPS电源-BJ01-备', 'device', 'PowerDevice', 'power', 'DC-SIMBJ01', 'CAB-SIMBJ0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-DH-UPS-BJ01-3', 'DH-UPS-BJ01-3', 'UPS电源-BJ01-3',  'device', 'PowerDevice', 'power', 'DC-SIMBJ01', 'CAB-SIMBJ0106', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-DH-UPS-BJ01-4', 'DH-UPS-BJ01-4', 'UPS电源-BJ01-4',  'device', 'PowerDevice', 'power', 'DC-SIMBJ01', 'CAB-SIMBJ0111', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-DH-UPS-SH01-1', 'DH-UPS-SH01-1', 'UPS电源-SH01-主', 'device', 'PowerDevice', 'power', 'DC-SIMSH01', 'CAB-SIMSH0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-DH-UPS-SH01-2', 'DH-UPS-SH01-2', 'UPS电源-SH01-备', 'device', 'PowerDevice', 'power', 'DC-SIMSH01', 'CAB-SIMSH0101', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-DH-UPS-SH01-3', 'DH-UPS-SH01-3', 'UPS电源-SH01-3',  'device', 'PowerDevice', 'power', 'DC-SIMSH01', 'CAB-SIMSH0106', 'in_use', NOW(), NOW(), NOW(), 0),
  ('SIM-DH-UPS-SH01-4', 'DH-UPS-SH01-4', 'UPS电源-SH01-4',  'device', 'PowerDevice', 'power', 'DC-SIMSH01', 'CAB-SIMSH0111', 'in_use', NOW(), NOW(), NOW(), 0);

-- 2.8 算力节点：裸金属 12 + VM宿主 12 = 24
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
(SELECT
  CONCAT('SIM-CMP-HST-', d.code, '-', LPAD(n,2,'0')),
  CONCAT('CMP-HST-', d.code, LPAD(n,2,'0')),
  CONCAT('算力宿主-', d.city, '-', LPAD(n,2,'0')),
  'device', 'Server', 'compute', d.dc_code,
  CONCAT('CAB-SIM', d.code, LPAD(1 + FLOOR((n-1)/6),2,'0')),
  'in_use', NOW(), NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city, 'DC-SIMBJ01' AS dc_code
   UNION ALL SELECT 'SH01', '上海一号', 'DC-SIMSH01') d
CROSS JOIN
  (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
   SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
   SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12) nums);
-- ---------------------------------------------------------------------------
-- 3. 告警规则 ops_alert_rule（30 条，4 个 domain）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_alert_rule
  (rule_code, rule_name, domain_code, metric_code, operator, threshold, duration_sec,
   level, silence_sec, notify_channels, auto_ticket, status,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  -- ===== device 10 条 =====
  ('SIM-RULE-DEV-CPU-W',    '服务器 CPU 使用率告警-警告',  'device', 'cpu_usage',       'gte', 80.0000, 120, 'warning',  600,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DEV-CPU-M',    '服务器 CPU 使用率告警-严重',  'device', 'cpu_usage',       'gte', 92.0000, 180, 'major',    300,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-DINGTALK-BK','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DEV-MEM-W',    '服务器内存使用率告警-警告',  'device', 'memory_usage',    'gte', 85.0000, 120, 'warning',  600,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DEV-MEM-M',    '服务器内存使用率告警-严重',  'device', 'memory_usage',    'gte', 95.0000, 180, 'major',    300,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DEV-TEMP-W',   '服务器温度告警-警告',        'device', 'temperature',     'gte', 38.0000, 30,  'warning',  900,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DEV-TEMP-M',   '服务器温度告警-严重',        'device', 'temperature',     'gte', 42.0000, 30,  'major',    600,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DEV-TEMP-C',   '服务器温度告警-紧急',        'device', 'temperature',     'gte', 48.0000, 15,  'critical', 300,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-DINGTALK-BK','SIM-EMAIL-PRI','SIM-EMAIL-BK'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DEV-POW-C',    '服务器掉电紧急告警',         'device', 'power_status',    'eq',  0.0000,  5,   'critical', 0,    JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DEV-FAN-W',    '服务器风扇异常',             'device', 'fan_status',      'ne',  1.0000,  120, 'warning',  1200, JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DEV-DISK-W',   '服务器磁盘使用率告警',       'device', 'disk_usage',      'gte', 85.0000, 300, 'warning',  600,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 0, 1, NOW(), NOW(), 'simdata','simdata',0),

  -- ===== network 8 条 =====
  ('SIM-RULE-NET-PORT-W',   '交换机端口使用率-警告',      'network','port_usage',      'gte', 70.0000, 120, 'warning',  900,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-NET-PORT-M',   '交换机端口使用率-严重',      'network','port_usage',      'gte', 90.0000, 120, 'major',    600,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-NET-LINK-C',   '链路 Down 紧急告警',         'network','link_down',       'eq',  1.0000,  10,  'critical', 0,    JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-NET-SW-W',     '交换机 CPU 使用率',          'network','cpu_usage',       'gte', 75.0000, 180, 'warning',  900,  JSON_ARRAY('SIM-DINGTALK-PRI'),                   0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-NET-SW-M',     '交换机 CPU 严重',            'network','cpu_usage',       'gte', 90.0000, 180, 'major',    600,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-NET-FW-W',     '防火墙会话数接近上限',       'network','session_usage',   'gte', 80.0000, 300, 'warning',  1200, JSON_ARRAY('SIM-DINGTALK-PRI'),                   0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-NET-ERR-W',    '端口错误包率告警',           'network','error_rate',      'gte', 1.0000, 120, 'warning',  600,  JSON_ARRAY('SIM-DINGTALK-PRI'),                   0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-NET-ABS-I',    '网络节点心跳丢失',           'network','heartbeat',       'absence', NULL,   60,  'info',     300,  JSON_ARRAY('SIM-DINGTALK-PRI'),                   0, 1, NOW(), NOW(), 'simdata','simdata',0),

  -- ===== storage 6 条 =====
  ('SIM-RULE-STO-USED-W',   '存储池使用率告警-警告',      'storage','disk_usage',      'gte', 75.0000, 600, 'warning',  1800, JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-STO-USED-M',   '存储池使用率告警-严重',      'storage','disk_usage',      'gte', 88.0000, 600, 'major',    900,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-STO-LAT-W',    '存储 IO 延迟告警',           'storage','latency',         'gte', 20.0000, 120, 'warning',  600,  JSON_ARRAY('SIM-DINGTALK-PRI'),                   0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-STO-LAT-M',    '存储 IO 延迟严重',           'storage','latency',         'gte', 50.0000, 120, 'major',    600,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-STO-DISK-C',   '磁盘健康状态故障',           'storage','disk_health',     'eq',  0.0000,  5,   'critical', 0,    JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-STO-DISK-W',   '磁盘健康状态预警',           'storage','disk_health',     'eq',  1.0000,  300, 'warning',  600,  JSON_ARRAY('SIM-DINGTALK-PRI'),                   0, 1, NOW(), NOW(), 'simdata','simdata',0),

  -- ===== donghuan 6 条 =====
  ('SIM-RULE-DH-TEMP-M',    '机房温度过高-严重',          'donghuan','temperature_high','gte', 30.0000, 60,  'major',    300,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DH-TEMP-C',    '机房温度过高-紧急',          'donghuan','temperature_high','gte', 35.0000, 30,  'critical', 0,    JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DH-HUM-W',     '机房湿度偏低',               'donghuan','humidity_low',    'lte', 25.0000, 120, 'warning',  600,  JSON_ARRAY('SIM-DINGTALK-PRI'),                   0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DH-HUM-M',     '机房湿度偏高',               'donghuan','humidity_high',   'gte', 75.0000, 120, 'major',    600,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DH-WATER-C',   '水浸检测紧急告警',           'donghuan','water_leak',      'eq',  1.0000,  5,   'critical', 0,    JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DH-SMOKE-C',   '烟雾检测紧急告警',           'donghuan','smoke',           'eq',  1.0000,  3,   'critical', 0,    JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DH-POW-M',     '配电回路负载过高',           'donghuan','power_load',      'gte', 80.0000, 120, 'major',    600,  JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 0, 1, NOW(), NOW(), 'simdata','simdata',0),
  ('SIM-RULE-DH-POW-C',     '配电回路过载紧急',           'donghuan','power_load',      'gte', 95.0000, 30,  'critical', 0,    JSON_ARRAY('SIM-DINGTALK-PRI','SIM-EMAIL-PRI'), 1, 1, NOW(), NOW(), 'simdata','simdata',0);

-- ---------------------------------------------------------------------------
-- 3.1 规则作用域 ops_alert_rule_scope（每条规则绑定 scope）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_alert_rule_scope
  (rule_id, scope_type, scope_value, create_time, update_time, create_by, update_by, deleted)
(SELECT r.id, 'domain', r.domain_code, NOW(), NOW(), 'simdata', 'simdata', 0
   FROM ops_alert_rule r WHERE r.deleted = 0);

-- 对 device 和 network 域的部分规则增加 cabinet / asset 精细作用域
INSERT IGNORE INTO ops_alert_rule_scope
  (rule_id, scope_type, scope_value, create_time, update_time, create_by, update_by, deleted)
(SELECT r.id, 'cabinet', 'CAB-SIMBJ0107', NOW(), NOW(), 'simdata', 'simdata', 0
   FROM ops_alert_rule r WHERE r.rule_code IN ('SIM-RULE-DEV-CPU-M','SIM-RULE-DEV-TEMP-C','SIM-RULE-DH-TEMP-C') AND r.deleted = 0);

INSERT IGNORE INTO ops_alert_rule_scope
  (rule_id, scope_type, scope_value, create_time, update_time, create_by, update_by, deleted)
(SELECT r.id, 'cabinet', 'CAB-SIMSH0103', NOW(), NOW(), 'simdata', 'simdata', 0
   FROM ops_alert_rule r WHERE r.rule_code IN ('SIM-RULE-NET-LINK-C','SIM-RULE-STO-DISK-C') AND r.deleted = 0);

INSERT IGNORE INTO ops_alert_rule_scope
  (rule_id, scope_type, scope_value, create_time, update_time, create_by, update_by, deleted)
(SELECT r.id, 'asset', 'SIM-SRV-BJ01-023', NOW(), NOW(), 'simdata', 'simdata', 0
   FROM ops_alert_rule r WHERE r.rule_code = 'SIM-RULE-DEV-POW-C' AND r.deleted = 0);

-- ---------------------------------------------------------------------------
-- 3.2 规则状态 ops_rule_state（部分规则 × 部分设备组合）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_rule_state
  (rule_id, asset_id, object_type, object_key, first_match_time, last_eval_time, match_count, state,
   create_time, update_time)
SELECT r.id, a.asset_id, 'device', '',
       DATE_SUB(NOW(), INTERVAL 3 HOUR),
       NOW(), 18, 'firing',
       NOW(), NOW()
FROM ops_alert_rule r
JOIN ops_asset_ref a ON a.domain_code = r.domain_code AND a.asset_type = 'device'
WHERE r.rule_code = 'SIM-RULE-DEV-TEMP-C' AND a.cabinet_code = 'CAB-SIMBJ0107' AND a.deleted = 0;

INSERT IGNORE INTO ops_rule_state
  (rule_id, asset_id, object_type, object_key, first_match_time, last_eval_time, match_count, state,
   create_time, update_time)
SELECT r.id, a.asset_id, 'device', '',
       DATE_SUB(NOW(), INTERVAL 5 HOUR),
       NOW(), 25, 'firing',
       NOW(), NOW()
FROM ops_alert_rule r
JOIN ops_asset_ref a ON a.domain_code = r.domain_code AND a.asset_type = 'device'
WHERE r.rule_code = 'SIM-RULE-DH-TEMP-C' AND a.cabinet_code = 'CAB-SIMBJ0107' AND a.deleted = 0;

INSERT IGNORE INTO ops_rule_state
  (rule_id, asset_id, object_type, object_key, first_match_time, last_eval_time, match_count, state,
   create_time, update_time)
SELECT r.id, a.asset_id, 'port', CONCAT('GiEthernet0/', n),
       DATE_SUB(NOW(), INTERVAL 2 HOUR),
       NOW(), 12, 'firing',
       NOW(), NOW()
FROM ops_alert_rule r
JOIN ops_asset_ref a ON a.domain_code = r.domain_code AND a.asset_type = 'device'
CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL SELECT 5) ports
WHERE r.rule_code = 'SIM-RULE-NET-LINK-C' AND a.cabinet_code = 'CAB-SIMSH0103' AND a.deleted = 0;

INSERT IGNORE INTO ops_rule_state
  (rule_id, asset_id, object_type, object_key, first_match_time, last_eval_time, match_count, state,
   create_time, update_time)
SELECT r.id, a.asset_id, 'device', '',
       DATE_SUB(NOW(), INTERVAL 1 HOUR),
       NOW(), 6, 'pending',
       NOW(), NOW()
FROM ops_alert_rule r
JOIN ops_asset_ref a ON a.domain_code = r.domain_code AND a.asset_type = 'device'
WHERE r.rule_code = 'SIM-RULE-DEV-CPU-W' AND MOD(a.asset_id, 7) = 0 AND a.deleted = 0;

INSERT IGNORE INTO ops_rule_state
  (rule_id, asset_id, object_type, object_key, first_match_time, last_eval_time, match_count, state,
   create_time, update_time)
SELECT r.id, a.asset_id, 'device', '',
       DATE_SUB(NOW(), INTERVAL 30 MINUTE),
       NOW(), 1, 'recovered',
       NOW(), NOW()
FROM ops_alert_rule r
JOIN ops_asset_ref a ON a.domain_code = r.domain_code AND a.asset_type = 'device'
WHERE r.rule_code = 'SIM-RULE-NET-ABS-I' AND a.cabinet_code = 'CAB-SIMBJ0111' AND a.deleted = 0;
-- ---------------------------------------------------------------------------
-- 4. 当前告警 ops_alert（80 条，level 分布 critical 15% / major 30% / warning 40% / info 15%）
--    status 分布 0(未确认)30% / 1(已确认)40% / 2(已清除)20% / 3(已关闭)10%
--    关键：机柜级掉电父告警 → 子告警 parent_alert_id 关联
-- ---------------------------------------------------------------------------

-- 4.0 父告警：机柜 BJ01-07 掉电（critical）—— 作为拓扑收敛根
INSERT IGNORE INTO ops_alert
  (alert_no, fingerprint, asset_id, asset_name, object_type, object_key,
   domain_code, rule_id, metric_code, level, alert_value, threshold,
   status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id,
   group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
SELECT
  CONCAT('ALT-SIM-PARENT-001'),
  CONCAT('fp-parent-', LPAD(a.id,8,'0')),
  a.asset_id, a.asset_name, 'cabinet', '',
  'donghuan', r.id, r.metric_code, 'critical', '1.0000', '0.0000',
  1,
  DATE_SUB(NOW(), INTERVAL 6 HOUR),
  NOW(),
  DATE_SUB(NOW(), INTERVAL 5 HOUR),
  NULL, NULL, 'wangwu', 'TKT-SIM-2026-0001',
  a.cabinet_code, NULL, 1,
  DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0
FROM ops_alert_rule r
CROSS JOIN ops_asset_ref a
WHERE r.rule_code = 'SIM-RULE-DH-WATER-C' AND a.asset_id = 'SIM-DH-GW-BJ0107';

-- 4.1 critical 12 条（15%） —— 含机柜掉电子告警
INSERT IGNORE INTO ops_alert
  (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code, rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id, group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('ALT-SIM-001', 'fp-00000001', 'SIM-SRV-BJ01-025', '服务器-北京一号-025', 'device', '', 'device', 7, 'power_status', 'critical', '0', '1', 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 5 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0001', 'CAB-SIMBJ0107', 1, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-002', 'fp-00000002', 'SIM-SRV-BJ01-026', '服务器-北京一号-026', 'device', '', 'device', 7, 'power_status', 'critical', '0', '1', 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 5 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0001', 'CAB-SIMBJ0107', 1, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-003', 'fp-00000003', 'SIM-SRV-BJ01-027', '服务器-北京一号-027', 'device', '', 'device', 7, 'power_status', 'critical', '0', '1', 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 5 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0001', 'CAB-SIMBJ0107', 1, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-004', 'fp-00000004', 'SIM-SRV-BJ01-028', '服务器-北京一号-028', 'device', '', 'device', 7, 'power_status', 'critical', '0', '1', 0, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, 'CAB-SIMBJ0107', 1, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-005', 'fp-00000005', 'SIM-STO-HW-BJ01-01', '华为 OceanStor-BJ01-A', 'disk', 'slot05', 'storage', 24, 'disk_health', 'critical', '0', '2', 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 3 HOUR), NULL, NULL, 'lisi', 'TKT-SIM-2026-0002', 'CAB-SIMBJ0111', NULL, 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-006', 'fp-00000006', 'SIM-STO-EMC-SH01-01', 'EMC VMAX-SH01-A', 'disk', 'slot12', 'storage', 24, 'disk_health', 'critical', '0', '2', 0, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, 'CAB-SIMSH0112', NULL, 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-007', 'fp-00000007', 'SIM-DH-GW-BJ0104', '动环网关-北京一号-04', 'point', 'smoke-01', 'donghuan', 30, 'smoke', 'critical', '1', '0', 0, DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, 'CAB-SIMBJ0104', NULL, 1, DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-008', 'fp-00000008', 'SIM-DH-GW-SH0108', '动环网关-上海一号-08', 'point', 'water-02', 'donghuan', 29, 'water_leak', 'critical', '1', '0', 2, DATE_SUB(NOW(), INTERVAL 8 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), DATE_SUB(NOW(), INTERVAL 7 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), NULL, 'wangwu', 'TKT-SIM-2026-0003', 'CAB-SIMSH0108', NULL, 1, DATE_SUB(NOW(), INTERVAL 8 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-009', 'fp-00000009', 'SIM-SRV-BJ01-023', '服务器-北京一号-023', 'device', '', 'device', 7, 'temperature', 'critical', '49.5', '48', 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 1 HOUR), NULL, NULL, 'lisi', 'TKT-SIM-2026-0004', 'CAB-SIMBJ0106', NULL, 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-010', 'fp-00000010', 'SIM-NET-SW-SH01-03', '接入交换机-SH01-01', 'port', 'GiEthernet0/12', 'network', 11, 'link_down', 'critical', '1', '0', 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 2 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0005', 'CAB-SIMSH0103', NULL, 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-011', 'fp-00000011', 'SIM-DH-GW-BJ0102', '动环网关-北京一号-02', 'point', 'smoke-03', 'donghuan', 30, 'smoke', 'critical', '1', '0', 3, DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 10 HOUR), DATE_SUB(NOW(), INTERVAL 11 HOUR), DATE_SUB(NOW(), INTERVAL 10 HOUR), DATE_SUB(NOW(), INTERVAL 9 HOUR), 'zhaoliu', 'TKT-SIM-2026-0006', 'CAB-SIMBJ0102', NULL, 1, DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 9 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-012', 'fp-00000012', 'SIM-SRV-SH01-015', '服务器-上海一号-015', 'device', '', 'device', 8, 'power_status', 'critical', '0', '1', 1, DATE_SUB(NOW(), INTERVAL 90 MINUTE), NOW(), DATE_SUB(NOW(), INTERVAL 60 MINUTE), NULL, NULL, 'lisi', 'TKT-SIM-2026-0007', 'CAB-SIMSH0104', NULL, 1, DATE_SUB(NOW(), INTERVAL 90 MINUTE), NOW(), 'simdata', 'simdata', 0);
-- 4.2 major 24 条（30%）
INSERT IGNORE INTO ops_alert
  (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code, rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id, group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('ALT-SIM-013', 'fp-00000013', 'SIM-SRV-BJ01-003', '服务器-北京一号-003', 'device', '', 'device', 2, 'cpu_usage', 'major', '94.2', '92', 0, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-014', 'fp-00000014', 'SIM-SRV-BJ01-007', '服务器-北京一号-007', 'device', '', 'device', 2, 'cpu_usage', 'major', '93.1', '92', 1, DATE_SUB(NOW(), INTERVAL 5 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 3 HOUR), NULL, NULL, 'lisi', 'TKT-SIM-2026-0008', 'CAB-SIMBJ0102', NULL, 1, DATE_SUB(NOW(), INTERVAL 5 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-015', 'fp-00000015', 'SIM-SRV-SH01-012', '服务器-上海一号-012', 'device', '', 'device', 4, 'memory_usage', 'major', '96.4', '95', 0, DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-016', 'fp-00000016', 'SIM-SRV-SH01-029', '服务器-上海一号-029', 'device', '', 'device', 4, 'memory_usage', 'major', '97.0', '95', 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 1 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0009', 'CAB-SIMSH0108', NULL, 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-017', 'fp-00000017', 'SIM-SRV-BJ01-042', '服务器-北京一号-042', 'device', '', 'device', 6, 'temperature', 'major', '44.5', '42', 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 2 HOUR), NULL, NULL, 'lisi', 'TKT-SIM-2026-0010', 'CAB-SIMBJ0111', NULL, 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-018', 'fp-00000018', 'SIM-NET-SW-BJ01-03', '接入交换机-BJ01-01', 'port', 'GiEthernet0/7', 'network', 12, 'port_usage', 'major', '92.1', '90', 0, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-019', 'fp-00000019', 'SIM-NET-SW-SH01-01', '核心交换机-SH01-A', 'device', '', 'network', 15, 'cpu_usage', 'major', '91.3', '90', 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 5 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0011', 'CAB-SIMSH0101', NULL, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-020', 'fp-00000020', 'SIM-STO-HW-SH01-01', '华为 OceanStor-SH01-A', 'pool', 'Pool-02', 'storage', 21, 'disk_usage', 'major', '89.5', '88', 2, DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 2 HOUR), DATE_SUB(NOW(), INTERVAL 11 HOUR), DATE_SUB(NOW(), INTERVAL 2 HOUR), NULL, 'lisi', 'TKT-SIM-2026-0012', 'CAB-SIMSH0111', NULL, 1, DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 2 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-021', 'fp-00000021', 'SIM-STO-EMC-BJ01-01', 'EMC VMAX-BJ01-A', 'io', 'lun-07', 'storage', 23, 'latency', 'major', '58.3', '50', 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 3 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0013', 'CAB-SIMBJ0112', NULL, 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-022', 'fp-00000022', 'SIM-DH-GW-BJ0107', '动环网关-北京一号-07', 'point', 'temp-03', 'donghuan', 25, 'temperature_high', 'major', '32.1', '30', 1, DATE_SUB(NOW(), INTERVAL 7 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 6 HOUR), NULL, NULL, 'lisi', 'TKT-SIM-2026-0001', 'CAB-SIMBJ0107', 1, 1, DATE_SUB(NOW(), INTERVAL 7 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-023', 'fp-00000023', 'SIM-DH-GW-SH0110', '动环网关-上海一号-10', 'point', 'hum-01', 'donghuan', 28, 'humidity_high', 'major', '78.2', '75', 0, DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-024', 'fp-00000024', 'SIM-DH-UPS-BJ01-1', 'UPS电源-BJ01-主', 'circuit', 'PWR-A', 'donghuan', 32, 'power_load', 'major', '87.4', '80', 1, DATE_SUB(NOW(), INTERVAL 5 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 4 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0014', 'CAB-SIMBJ0101', NULL, 1, DATE_SUB(NOW(), INTERVAL 5 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-025', 'fp-00000025', 'SIM-SRV-BJ01-015', '服务器-北京一号-015', 'device', '', 'device', 6, 'temperature', 'major', '43.2', '42', 0, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-026', 'fp-00000026', 'SIM-SRV-SH01-043', '服务器-上海一号-043', 'device', '', 'device', 6, 'temperature', 'major', '42.8', '42', 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 2 HOUR), NULL, NULL, 'lisi', 'TKT-SIM-2026-0015', 'CAB-SIMSH0111', NULL, 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-027', 'fp-00000027', 'SIM-NET-FW-BJ01-01', '边界防火墙-BJ01-A', 'device', '', 'network', 16, 'session_usage', 'major', '83.5', '80', 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 2 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0016', 'CAB-SIMBJ0102', NULL, 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-028', 'fp-00000028', 'SIM-NET-RTR-SH01-01', '出口路由器-SH01-01', 'device', '', 'network', 15, 'cpu_usage', 'major', '92.0', '90', 0, DATE_SUB(NOW(), INTERVAL 60 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 60 MINUTE), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-029', 'fp-00000029', 'SIM-STO-INSP-BJ01-01', '浪潮 AS5000-BJ01-A', 'pool', 'data-pool-01', 'storage', 21, 'disk_usage', 'major', '90.3', '88', 1, DATE_SUB(NOW(), INTERVAL 8 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 6 HOUR), NULL, NULL, 'lisi', 'TKT-SIM-2026-0017', 'CAB-SIMBJ0113', NULL, 1, DATE_SUB(NOW(), INTERVAL 8 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-030', 'fp-00000030', 'SIM-STO-HW-BJ01-02', '华为 OceanStor-BJ01-B', 'io', 'lun-meta', 'storage', 23, 'latency', 'major', '52.1', '50', 2, DATE_SUB(NOW(), INTERVAL 14 HOUR), DATE_SUB(NOW(), INTERVAL 3 HOUR), DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 3 HOUR), NULL, 'wangwu', 'TKT-SIM-2026-0018', 'CAB-SIMBJ0111', NULL, 1, DATE_SUB(NOW(), INTERVAL 14 HOUR), DATE_SUB(NOW(), INTERVAL 3 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-031', 'fp-00000031', 'SIM-DH-GW-BJ0109', '动环网关-北京一号-09', 'point', 'temp-01', 'donghuan', 25, 'temperature_high', 'major', '31.0', '30', 3, DATE_SUB(NOW(), INTERVAL 16 HOUR), DATE_SUB(NOW(), INTERVAL 14 HOUR), DATE_SUB(NOW(), INTERVAL 15 HOUR), DATE_SUB(NOW(), INTERVAL 14 HOUR), DATE_SUB(NOW(), INTERVAL 12 HOUR), 'zhaoliu', 'TKT-SIM-2026-0019', 'CAB-SIMBJ0109', NULL, 1, DATE_SUB(NOW(), INTERVAL 16 HOUR), DATE_SUB(NOW(), INTERVAL 12 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-032', 'fp-00000032', 'SIM-DH-UPS-SH01-2', 'UPS电源-SH01-备', 'circuit', 'PWR-B-02', 'donghuan', 32, 'power_load', 'major', '85.2', '80', 1, DATE_SUB(NOW(), INTERVAL 9 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 7 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0020', 'CAB-SIMSH0101', NULL, 1, DATE_SUB(NOW(), INTERVAL 9 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-033', 'fp-00000033', 'SIM-NET-SW-BJ01-05', '接入交换机-BJ01-03', 'port', 'GiEthernet0/24', 'network', 12, 'port_usage', 'major', '91.0', '90', 0, DATE_SUB(NOW(), INTERVAL 90 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 90 MINUTE), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-034', 'fp-00000034', 'SIM-SRV-SH01-050', '服务器-上海一号-050', 'device', '', 'device', 4, 'memory_usage', 'major', '95.8', '95', 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 3 HOUR), NULL, NULL, 'lisi', 'TKT-SIM-2026-0021', 'CAB-SIMSH0113', NULL, 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-035', 'fp-00000035', 'SIM-SRV-BJ01-030', '服务器-北京一号-030', 'device', '', 'device', 2, 'cpu_usage', 'major', '93.5', '92', 0, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-036', 'fp-00000036', 'SIM-STO-EMC-BJ01-02', 'EMC VMAX-BJ01-B', 'pool', 'pool-production', 'storage', 21, 'disk_usage', 'major', '89.9', '88', 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 5 HOUR), NULL, NULL, 'wangwu', 'TKT-SIM-2026-0022', 'CAB-SIMBJ0112', NULL, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0);
-- 4.3 warning 32 条（40%）
INSERT IGNORE INTO ops_alert
  (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code, rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id, group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('ALT-SIM-037', 'fp-00000037', 'SIM-SRV-BJ01-001', '服务器-北京一号-001', 'device', '', 'device', 1, 'cpu_usage', 'warning', '82.1', '80', 0, DATE_SUB(NOW(), INTERVAL 5 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 5 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-038', 'fp-00000038', 'SIM-SRV-BJ01-005', '服务器-北京一号-005', 'device', '', 'device', 1, 'cpu_usage', 'warning', '81.3', '80', 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 4 HOUR), NULL, NULL, 'lisi', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-039', 'fp-00000039', 'SIM-SRV-SH01-004', '服务器-上海一号-004', 'device', '', 'device', 3, 'memory_usage', 'warning', '87.2', '85', 0, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-040', 'fp-00000040', 'SIM-SRV-SH01-018', '服务器-上海一号-018', 'device', '', 'device', 3, 'memory_usage', 'warning', '86.5', '85', 1, DATE_SUB(NOW(), INTERVAL 8 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 6 HOUR), NULL, NULL, 'wangwu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 8 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-041', 'fp-00000041', 'SIM-SRV-BJ01-037', '服务器-北京一号-037', 'device', '', 'device', 5, 'temperature', 'warning', '39.2', '38', 0, DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-042', 'fp-00000042', 'SIM-SRV-SH01-045', '服务器-上海一号-045', 'device', '', 'device', 5, 'temperature', 'warning', '38.4', '38', 2, DATE_SUB(NOW(), INTERVAL 15 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), DATE_SUB(NOW(), INTERVAL 14 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 15 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-043', 'fp-00000043', 'SIM-SRV-BJ01-011', '服务器-北京一号-011', 'device', '', 'device', 9, 'fan_status', 'warning', '0', '1', 0, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-044', 'fp-00000044', 'SIM-SRV-SH01-033', '服务器-上海一号-033', 'device', '', 'device', 9, 'fan_status', 'warning', '0', '1', 1, DATE_SUB(NOW(), INTERVAL 7 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 6 HOUR), NULL, NULL, 'lisi', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 7 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-045', 'fp-00000045', 'SIM-SRV-BJ01-053', '服务器-北京一号-053', 'device', '', 'device', 10, 'disk_usage', 'warning', '87.1', '85', 0, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-046', 'fp-00000046', 'SIM-SRV-SH01-058', '服务器-上海一号-058', 'device', '', 'device', 10, 'disk_usage', 'warning', '86.0', '85', 1, DATE_SUB(NOW(), INTERVAL 10 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 9 HOUR), NULL, NULL, 'wangwu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 10 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-047', 'fp-00000047', 'SIM-NET-SW-BJ01-01', '核心交换机-BJ01-A', 'port', 'GiEthernet0/5', 'network', 11, 'port_usage', 'warning', '73.5', '70', 0, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-048', 'fp-00000048', 'SIM-NET-SW-SH01-02', '核心交换机-SH01-B', 'port', 'GiEthernet0/2', 'network', 11, 'port_usage', 'warning', '71.8', '70', 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 3 HOUR), NULL, NULL, 'lisi', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-049', 'fp-00000049', 'SIM-NET-SW-BJ01-04', '接入交换机-BJ01-02', 'device', '', 'network', 14, 'cpu_usage', 'warning', '76.2', '75', 0, DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-050', 'fp-00000050', 'SIM-NET-RTR-BJ01-01', '出口路由器-BJ01-01', 'device', '', 'network', 14, 'cpu_usage', 'warning', '78.0', '75', 1, DATE_SUB(NOW(), INTERVAL 5 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 4 HOUR), NULL, NULL, 'wangwu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 5 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-051', 'fp-00000051', 'SIM-NET-FW-SH01-01', '边界防火墙-SH01-A', 'port', 'GiEthernet0/1', 'network', 17, 'error_rate', 'warning', '1.2', '1', 2, DATE_SUB(NOW(), INTERVAL 10 HOUR), DATE_SUB(NOW(), INTERVAL 2 HOUR), DATE_SUB(NOW(), INTERVAL 9 HOUR), DATE_SUB(NOW(), INTERVAL 2 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 10 HOUR), DATE_SUB(NOW(), INTERVAL 2 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-052', 'fp-00000052', 'SIM-STO-HW-BJ01-01', '华为 OceanStor-BJ01-A', 'pool', 'Pool-01', 'storage', 20, 'disk_usage', 'warning', '78.4', '75', 0, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-053', 'fp-00000053', 'SIM-STO-EMC-SH01-02', 'EMC VMAX-SH01-B', 'pool', 'archive-pool', 'storage', 20, 'disk_usage', 'warning', '76.1', '75', 1, DATE_SUB(NOW(), INTERVAL 8 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 7 HOUR), NULL, NULL, 'lisi', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 8 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-054', 'fp-00000054', 'SIM-STO-INSP-SH01-01', '浪潮 AS5000-SH01-A', 'io', 'lun-db-01', 'storage', 22, 'latency', 'warning', '23.7', '20', 0, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-055', 'fp-00000055', 'SIM-DH-GW-BJ0103', '动环网关-北京一号-03', 'point', 'hum-02', 'donghuan', 27, 'humidity_low', 'warning', '22.1', '25', 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 3 HOUR), NULL, NULL, 'wangwu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 4 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-056', 'fp-00000056', 'SIM-DH-GW-SH0105', '动环网关-上海一号-05', 'point', 'temp-05', 'donghuan', 25, 'temperature_high', 'warning', '28.3', '30', 0, DATE_SUB(NOW(), INTERVAL 50 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 50 MINUTE), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-057', 'fp-00000057', 'SIM-NET-FW-BJ01-02', '边界防火墙-BJ01-B', 'port', 'GiEthernet0/8', 'network', 17, 'error_rate', 'warning', '1.1', '1', 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 2 HOUR), NULL, NULL, 'lisi', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-058', 'fp-00000058', 'SIM-NET-RTR-SH01-02', '出口路由器-SH01-02', 'device', '', 'network', 14, 'cpu_usage', 'warning', '77.1', '75', 2, DATE_SUB(NOW(), INTERVAL 20 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), DATE_SUB(NOW(), INTERVAL 18 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 20 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-059', 'fp-00000059', 'SIM-SRV-SH01-002', '服务器-上海一号-002', 'device', '', 'device', 1, 'cpu_usage', 'warning', '81.5', '80', 0, DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-060', 'fp-00000060', 'SIM-SRV-BJ01-048', '服务器-北京一号-048', 'device', '', 'device', 3, 'memory_usage', 'warning', '85.7', '85', 1, DATE_SUB(NOW(), INTERVAL 9 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 8 HOUR), NULL, NULL, 'wangwu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 9 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-061', 'fp-00000061', 'SIM-STO-HW-SH01-02', '华为 OceanStor-SH01-B', 'disk', 'slot07', 'storage', 25, 'disk_health', 'warning', '1', '2', 0, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-062', 'fp-00000062', 'SIM-DH-GW-BJ0106', '动环网关-北京一号-06', 'point', 'hum-03', 'donghuan', 27, 'humidity_low', 'warning', '23.5', '25', 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 5 HOUR), NULL, NULL, 'lisi', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-063', 'fp-00000063', 'SIM-SRV-BJ01-059', '服务器-北京一号-059', 'device', '', 'device', 10, 'disk_usage', 'warning', '86.8', '85', 3, DATE_SUB(NOW(), INTERVAL 18 HOUR), DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 17 HOUR), DATE_SUB(NOW(), INTERVAL 14 HOUR), DATE_SUB(NOW(), INTERVAL 10 HOUR), 'zhaoliu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 18 HOUR), DATE_SUB(NOW(), INTERVAL 10 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-064', 'fp-00000064', 'SIM-NET-SW-SH01-04', '接入交换机-SH01-02', 'port', 'GiEthernet0/18', 'network', 11, 'port_usage', 'warning', '74.2', '70', 0, DATE_SUB(NOW(), INTERVAL 45 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 45 MINUTE), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-065', 'fp-00000065', 'SIM-SRV-SH01-022', '服务器-上海一号-022', 'device', '', 'device', 5, 'temperature', 'warning', '38.7', '38', 1, DATE_SUB(NOW(), INTERVAL 7 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 6 HOUR), NULL, NULL, 'wangwu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 7 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-066', 'fp-00000066', 'SIM-STO-EMC-BJ01-01', 'EMC VMAX-BJ01-A', 'io', 'lun-report', 'storage', 22, 'latency', 'warning', '21.3', '20', 0, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 2 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-067', 'fp-00000067', 'SIM-NET-SW-BJ01-06', '接入交换机-BJ01-04', 'device', '', 'network', 14, 'cpu_usage', 'warning', '75.5', '75', 2, DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 4 HOUR), DATE_SUB(NOW(), INTERVAL 10 HOUR), DATE_SUB(NOW(), INTERVAL 4 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 4 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-068', 'fp-00000068', 'SIM-DH-UPS-BJ01-3', 'UPS电源-BJ01-3', 'circuit', 'PWR-C', 'donghuan', 32, 'power_load', 'warning', '78.5', '80', 0, DATE_SUB(NOW(), INTERVAL 15 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 15 MINUTE), NOW(), 'simdata', 'simdata', 0);
-- 4.4 info 12 条（15%）
INSERT IGNORE INTO ops_alert
  (alert_no, fingerprint, asset_id, asset_name, object_type, object_key, domain_code, rule_id, metric_code, level, alert_value, threshold, status, first_time, last_time, ack_time, clear_time, close_time, ack_by, ticket_id, group_key, parent_alert_id, auto_clear, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('ALT-SIM-069', 'fp-00000069', 'SIM-SRV-BJ01-020', '服务器-北京一号-020', 'device', '', 'device', 1, 'cpu_usage', 'info', '45.2', '80', 2, DATE_SUB(NOW(), INTERVAL 8 HOUR), DATE_SUB(NOW(), INTERVAL 7 HOUR), DATE_SUB(NOW(), INTERVAL 7 HOUR), DATE_SUB(NOW(), INTERVAL 7 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 8 HOUR), DATE_SUB(NOW(), INTERVAL 7 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-070', 'fp-00000070', 'SIM-NET-SW-BJ01-02', '核心交换机-BJ01-B', 'device', '', 'network', 18, 'heartbeat', 'info', '0', '60', 1, DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), DATE_SUB(NOW(), INTERVAL 20 MINUTE), NULL, NULL, 'wangwu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-071', 'fp-00000071', 'SIM-SRV-SH01-038', '服务器-上海一号-038', 'device', '', 'device', 3, 'memory_usage', 'info', '47.8', '85', 2, DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 10 HOUR), DATE_SUB(NOW(), INTERVAL 11 HOUR), DATE_SUB(NOW(), INTERVAL 10 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 10 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-072', 'fp-00000072', 'SIM-DH-GW-SH0111', '动环网关-上海一号-11', 'device', '', 'donghuan', 27, 'humidity_low', 'info', '28.0', '25', 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 5 HOUR), NULL, NULL, 'lisi', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-073', 'fp-00000073', 'SIM-SRV-BJ01-055', '服务器-北京一号-055', 'device', '', 'device', 5, 'temperature', 'info', '32.0', '38', 2, DATE_SUB(NOW(), INTERVAL 20 HOUR), DATE_SUB(NOW(), INTERVAL 16 HOUR), DATE_SUB(NOW(), INTERVAL 18 HOUR), DATE_SUB(NOW(), INTERVAL 16 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 20 HOUR), DATE_SUB(NOW(), INTERVAL 16 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-074', 'fp-00000074', 'SIM-NET-SW-SH01-06', '接入交换机-SH01-04', 'device', '', 'network', 18, 'heartbeat', 'info', '0', '60', 0, DATE_SUB(NOW(), INTERVAL 5 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 5 MINUTE), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-075', 'fp-00000075', 'SIM-STO-INSP-SH01-02', '浪潮 AS5000-SH01-B', 'disk', 'slot09', 'storage', 25, 'disk_health', 'info', '2', '2', 3, DATE_SUB(NOW(), INTERVAL 24 HOUR), DATE_SUB(NOW(), INTERVAL 22 HOUR), DATE_SUB(NOW(), INTERVAL 23 HOUR), DATE_SUB(NOW(), INTERVAL 22 HOUR), DATE_SUB(NOW(), INTERVAL 20 HOUR), 'zhaoliu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 24 HOUR), DATE_SUB(NOW(), INTERVAL 20 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-076', 'fp-00000076', 'SIM-SRV-SH01-054', '服务器-上海一号-054', 'device', '', 'device', 9, 'fan_status', 'info', '1', '1', 2, DATE_SUB(NOW(), INTERVAL 18 HOUR), DATE_SUB(NOW(), INTERVAL 12 HOUR), DATE_SUB(NOW(), INTERVAL 16 HOUR), DATE_SUB(NOW(), INTERVAL 12 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 18 HOUR), DATE_SUB(NOW(), INTERVAL 12 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-077', 'fp-00000077', 'SIM-SRV-BJ01-060', '服务器-北京一号-060', 'device', '', 'device', 10, 'disk_usage', 'info', '55.2', '85', 2, DATE_SUB(NOW(), INTERVAL 30 HOUR), DATE_SUB(NOW(), INTERVAL 28 HOUR), DATE_SUB(NOW(), INTERVAL 29 HOUR), DATE_SUB(NOW(), INTERVAL 28 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 30 HOUR), DATE_SUB(NOW(), INTERVAL 28 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-078', 'fp-00000078', 'SIM-DH-UPS-SH01-3', 'UPS电源-SH01-3', 'circuit', 'PWR-D-01', 'donghuan', 32, 'power_load', 'info', '45.0', '80', 1, DATE_SUB(NOW(), INTERVAL 12 HOUR), NOW(), DATE_SUB(NOW(), INTERVAL 11 HOUR), NULL, NULL, 'wangwu', NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 12 HOUR), NOW(), 'simdata', 'simdata', 0),
  ('ALT-SIM-079', 'fp-00000079', 'SIM-SRV-SH01-009', '服务器-上海一号-009', 'device', '', 'device', 1, 'cpu_usage', 'info', '52.3', '80', 2, DATE_SUB(NOW(), INTERVAL 40 HOUR), DATE_SUB(NOW(), INTERVAL 38 HOUR), DATE_SUB(NOW(), INTERVAL 39 HOUR), DATE_SUB(NOW(), INTERVAL 38 HOUR), NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 40 HOUR), DATE_SUB(NOW(), INTERVAL 38 HOUR), 'simdata', 'simdata', 0),
  ('ALT-SIM-080', 'fp-00000080', 'SIM-NET-FW-SH01-02', '边界防火墙-SH01-B', 'port', 'GiEthernet0/6', 'network', 17, 'error_rate', 'info', '0.2', '1', 0, DATE_SUB(NOW(), INTERVAL 25 MINUTE), NOW(), NULL, NULL, NULL, NULL, NULL, NULL, NULL, 1, DATE_SUB(NOW(), INTERVAL 25 MINUTE), NOW(), 'simdata', 'simdata', 0);
-- 4.5 修正父告警 parent_alert_id（之前 INSERT IGNORE 时 parent_alert_id=1 是占位，实际父告警 id 应为动态获取）
-- 先获取父告警 id 并更新子告警
SET @parent_alert_id := (SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-PARENT-001' AND deleted = 0 LIMIT 1);
UPDATE ops_alert SET parent_alert_id = @parent_alert_id
WHERE alert_no IN ('ALT-SIM-001','ALT-SIM-002','ALT-SIM-003','ALT-SIM-004','ALT-SIM-022') AND deleted = 0;

-- ---------------------------------------------------------------------------
-- 5. 告警事件 ops_alert_event（每条告警 2-5 事件，按时间正序）
-- ---------------------------------------------------------------------------
-- 自动生成：对所有活跃告警（status 0/1）插入 create + notify + ack 事件
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT
  a.id, 'create', NULL, a.status, 'system',
  CONCAT('告警触发：', a.alert_value, ' ', a.metric_code, ' (阈值 ', a.threshold, ')'),
  a.first_time
FROM ops_alert a WHERE a.deleted = 0 AND a.first_time IS NOT NULL;

-- ack 事件（status 1 的告警有 ack_time）
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT
  a.id, 'ack', 0, 1, COALESCE(a.ack_by,'system'),
  CONCAT('确认告警，操作人：', COALESCE(a.ack_by,'system')),
  a.ack_time
FROM ops_alert a WHERE a.deleted = 0 AND a.ack_time IS NOT NULL AND a.status IN (1,2,3);

-- clear 事件（status 2 的告警有 clear_time）
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT
  a.id, 'clear', 1, 2, 'system',
  '条件恢复，自动清除',
  a.clear_time
FROM ops_alert a WHERE a.deleted = 0 AND a.clear_time IS NOT NULL AND a.status IN (2,3);

-- close 事件（status 3 的告警有 close_time）
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT
  a.id, 'close', 2, 3, COALESCE(a.ack_by,'zhaoliu'),
  '工单已关闭，手动关闭告警',
  a.close_time
FROM ops_alert a WHERE a.deleted = 0 AND a.close_time IS NOT NULL AND a.status = 3;

-- 补充 notify 事件（前 40 条告警）
INSERT IGNORE INTO ops_alert_event
  (alert_id, event_type, from_status, to_status, operator, detail, create_time)
SELECT
  a.id, 'notify', a.status, a.status, 'system',
  CONCAT('通知发送至渠道：DINGTALK-PRI'),
  DATE_ADD(a.first_time, INTERVAL 10 SECOND)
FROM ops_alert a WHERE a.deleted = 0 AND a.id BETWEEN 1 AND 40;

-- ---------------------------------------------------------------------------
-- 6. 告警收敛分组 ops_alert_group（5 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_alert_group
  (group_key, group_type, root_alert_id, member_count, first_time, last_time, status, create_time, update_time)
VALUES
  ('CAB-SIMBJ0107', 'cabinet', (SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-PARENT-001' LIMIT 1), 5, DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 0, NOW(), NOW()),
  ('DC-SIMBJ01', 'datacenter', (SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-005' LIMIT 1), 8, DATE_SUB(NOW(), INTERVAL 8 HOUR), NOW(), 0, NOW(), NOW()),
  ('CAB-SIMSH0103', 'cabinet', (SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-010' LIMIT 1), 3, DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), 0, NOW(), NOW()),
  ('CAB-SIMBJ0102', 'cabinet', (SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-007' LIMIT 1), 4, DATE_SUB(NOW(), INTERVAL 30 MINUTE), NOW(), 0, NOW(), NOW()),
  ('CAB-SIMSH0108', 'cabinet', (SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-008' LIMIT 1), 2, DATE_SUB(NOW(), INTERVAL 8 HOUR), DATE_SUB(NOW(), INTERVAL 1 HOUR), 1, NOW(), NOW());

-- ---------------------------------------------------------------------------
-- 7. 通知记录 ops_alert_notify_log（80-120 条，success 85% / failed 15%）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_alert_notify_log
  (alert_id, channel_code, channel_type, target, status, retry_count, error_message, send_time, create_time)
SELECT
  a.id, ch.channel_code, ch.channel_type,
  CASE WHEN ch.channel_type = 'dingtalk' THEN CONCAT('group-sim-', a.id % 10)
       ELSE CONCAT('ops', a.id % 50, '@sim.local') END,
  IF(a.id % 7 = 0, 'failed', 'success'),
  CASE WHEN a.id % 7 = 0 THEN (a.id % 3) ELSE 0 END,
  IF(a.id % 7 = 0, 'timeout after 5000ms', NULL),
  DATE_ADD(a.first_time, INTERVAL (10 + a.id % 50) SECOND),
  DATE_ADD(a.first_time, INTERVAL (10 + a.id % 50) SECOND)
FROM ops_alert a
JOIN ops_notify_channel ch ON ch.deleted = 0 AND ch.status = 1 AND ch.channel_code IN ('SIM-DINGTALK-PRI','SIM-EMAIL-PRI')
WHERE a.deleted = 0 AND a.id BETWEEN 1 AND 80;

-- 补充钉钉备通道通知（部分）
INSERT IGNORE INTO ops_alert_notify_log
  (alert_id, channel_code, channel_type, target, status, retry_count, error_message, send_time, create_time)
SELECT
  a.id, 'SIM-DINGTALK-BK', 'dingtalk',
  CONCAT('backup-group-', a.id % 5),
  'success', 0, NULL,
  DATE_ADD(a.first_time, INTERVAL 30 SECOND),
  DATE_ADD(a.first_time, INTERVAL 30 SECOND)
FROM ops_alert a
WHERE a.deleted = 0 AND a.level IN ('critical','major') AND a.id BETWEEN 1 AND 40;
-- ---------------------------------------------------------------------------
-- 8. 设备快照 ops_device_snapshot（对所有 device 类型资产）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_device_snapshot
  (asset_id, asset_name, power_status, cpu_usage, memory_usage, disk_usage,
   power_supply, fan_status, temperature, firmware, model, vendor,
   collect_time, create_time, update_time)
SELECT
  a.asset_id,
  a.asset_name,
  -- power_status: 大多数 on；部分机柜掉电的 4 台服务器 off；一台退化 unknown
  CASE WHEN a.asset_id IN ('SIM-SRV-BJ01-025','SIM-SRV-BJ01-026','SIM-SRV-BJ01-027','SIM-SRV-BJ01-028') THEN 'off'
       WHEN a.asset_id IN ('SIM-SRV-BJ01-023','SIM-SRV-BJ01-001') THEN 'unknown'
       ELSE 'on' END,
  -- cpu_usage: 按告警分布，部分高位
  CASE WHEN a.asset_id = 'SIM-SRV-BJ01-003' THEN 94.2
       WHEN a.asset_id = 'SIM-SRV-BJ01-007' THEN 93.1
       WHEN a.asset_id = 'SIM-SRV-SH01-002' THEN 81.5
       WHEN MOD(CRC32(a.asset_id), 100) < 5 THEN 70 + MOD(CRC32(a.asset_id), 25)
       WHEN MOD(CRC32(a.asset_id), 100) < 15 THEN 50 + MOD(CRC32(a.asset_id), 20)
       ELSE 15 + MOD(CRC32(a.asset_id), 40) END,
  -- memory_usage
  CASE WHEN a.asset_id = 'SIM-SRV-SH01-012' THEN 96.4
       WHEN a.asset_id = 'SIM-SRV-SH01-029' THEN 97.0
       WHEN MOD(CRC32(a.asset_id), 100) < 8 THEN 75 + MOD(CRC32(a.asset_id), 20)
       ELSE 20 + MOD(CRC32(a.asset_id), 45) END,
  -- disk_usage
  CASE WHEN MOD(CRC32(a.asset_id), 100) < 6 THEN 70 + MOD(CRC32(a.asset_id), 20)
       ELSE 30 + MOD(CRC32(a.asset_id), 50) END,
  '2N-冗余',
  'normal',
  -- temperature
  CASE WHEN a.asset_id = 'SIM-SRV-BJ01-023' THEN 49.5
       WHEN a.asset_id = 'SIM-SRV-BJ01-037' THEN 39.2
       ELSE 28 + MOD(CRC32(a.asset_id), 15) END,
  -- firmware/model/vendor 按资产前缀分
  CASE WHEN a.asset_id LIKE 'SIM-SRV-%' THEN 'iDRAC-6.00.00.00'
       WHEN a.asset_id LIKE 'SIM-NET-SW-%' THEN 'IOS-XE-17.9.2'
       WHEN a.asset_id LIKE 'SIM-NET-RTR-%' THEN 'IOS-XR-7.10'
       WHEN a.asset_id LIKE 'SIM-NET-FW-%' THEN 'PAN-OS-11.0'
       WHEN a.asset_id LIKE 'SIM-STO-HW-%' THEN 'OceanStor-OS-8.3'
       WHEN a.asset_id LIKE 'SIM-STO-EMC-%' THEN 'VMAX-OS-9.2'
       WHEN a.asset_id LIKE 'SIM-STO-INSP-%' THEN 'Inspur-OS-3.5'
       WHEN a.asset_id LIKE 'SIM-SEC-%' THEN 'CentOS-7.9'
       WHEN a.asset_id LIKE 'SIM-DH-GW-%' THEN 'modbus-gateway-2.1'
       WHEN a.asset_id LIKE 'SIM-DH-UPS-%' THEN 'UPS-OS-5.3'
       WHEN a.asset_id LIKE 'SIM-CMP-%' THEN 'BMC-2.5'
       ELSE 'firmware-default' END,
  CASE WHEN a.asset_id LIKE 'SIM-SRV-%' THEN 'DL380-Gen10'
       WHEN a.asset_id LIKE 'SIM-NET-SW-BJ01-0[12]' THEN 'C9500-48Y4C'
       WHEN a.asset_id LIKE 'SIM-NET-SW-%' THEN 'C9200-48P'
       WHEN a.asset_id LIKE 'SIM-NET-RTR-%' THEN 'ASR1002-X'
       WHEN a.asset_id LIKE 'SIM-NET-FW-%' THEN 'PA-5260'
       WHEN a.asset_id LIKE 'SIM-STO-HW-%' THEN 'OceanStor-6800'
       WHEN a.asset_id LIKE 'SIM-STO-EMC-%' THEN 'VMAX-2500F'
       WHEN a.asset_id LIKE 'SIM-STO-INSP-%' THEN 'AS5000'
       WHEN a.asset_id LIKE 'SIM-SEC-WAF-%' THEN 'WAF-2000'
       WHEN a.asset_id LIKE 'SIM-SEC-IDS-%' THEN 'IDS-N900'
       WHEN a.asset_id LIKE 'SIM-SEC-BST-%' THEN 'Bastion-Pro'
       WHEN a.asset_id LIKE 'SIM-DH-GW-%' THEN 'DH-GW-880'
       WHEN a.asset_id LIKE 'SIM-DH-UPS-%' THEN 'UPS-30kVA'
       WHEN a.asset_id LIKE 'SIM-CMP-%' THEN 'NF5280M6'
       ELSE 'unknown' END,
  CASE WHEN a.asset_id LIKE 'SIM-SRV-%' THEN 'HPE'
       WHEN a.asset_id LIKE 'SIM-NET-SW-%' OR a.asset_id LIKE 'SIM-NET-RTR-%' THEN 'Cisco'
       WHEN a.asset_id LIKE 'SIM-NET-FW-%' THEN 'PaloAlto'
       WHEN a.asset_id LIKE 'SIM-STO-HW-%' THEN 'Huawei'
       WHEN a.asset_id LIKE 'SIM-STO-EMC-%' THEN 'DellEMC'
       WHEN a.asset_id LIKE 'SIM-STO-INSP-%' THEN 'Inspur'
       WHEN a.asset_id LIKE 'SIM-SEC-WAF-%' OR a.asset_id LIKE 'SIM-SEC-IDS-%' THEN 'QiAnXin'
       WHEN a.asset_id LIKE 'SIM-SEC-BST-%' THEN 'JumpServer'
       WHEN a.asset_id LIKE 'SIM-DH-%' THEN 'Huawei'
       WHEN a.asset_id LIKE 'SIM-CMP-%' THEN 'Inspur'
       ELSE 'Unknown' END,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(a.asset_id), 5) MINUTE),
  NOW(), NOW()
FROM ops_asset_ref a
WHERE a.asset_type = 'device' AND a.deleted = 0;

-- ---------------------------------------------------------------------------
-- 9. 设备故障台账 ops_device_fault（25 条，open 20% / repairing 30% / closed 50%）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_device_fault
  (fault_no, asset_id, asset_name, domain_code, fault_type, level, description,
   discover_time, repair_time, repair_operator, spare_parts, ticket_id, status, remark,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('FLT-SIM-001','SIM-SRV-BJ01-023','服务器-北京一号-023','device','hardware','critical','CPU过热导致频繁重启',
   DATE_SUB(NOW(), INTERVAL 36 HOUR), DATE_SUB(NOW(), INTERVAL 24 HOUR), 'wangwu', '散热风扇组件×2','TKT-SIM-2026-0004','closed','已更换散热模块',
   DATE_SUB(NOW(), INTERVAL 36 HOUR), DATE_SUB(NOW(), INTERVAL 20 HOUR), 'ops-admin','wangwu',0),
  ('FLT-SIM-002','SIM-STO-HW-BJ01-01','华为 OceanStor-BJ01-A','storage','hardware','critical','SAS磁盘slot05坏道',
   DATE_SUB(NOW(), INTERVAL 18 HOUR), NULL, 'lisi','固态硬盘 3.84TB','TKT-SIM-2026-0002','repairing','等待备件',
   DATE_SUB(NOW(), INTERVAL 18 HOUR), NOW(), 'ops-admin','lisi',0),
  ('FLT-SIM-003','SIM-STO-EMC-SH01-01','EMC VMAX-SH01-A','storage','hardware','critical','存储节点 controller 故障',
   DATE_SUB(NOW(), INTERVAL 10 HOUR), NULL, NULL, NULL,'TKT-SIM-2026-0023','open','厂商现场排查中',
   DATE_SUB(NOW(), INTERVAL 10 HOUR), NOW(), 'ops-admin','ops-admin',0),
  ('FLT-SIM-004','SIM-DH-UPS-BJ01-1','UPS电源-BJ01-主','power','hardware','major','UPS电池组B05单体电压异常',
   DATE_SUB(NOW(), INTERVAL 72 HOUR), DATE_SUB(NOW(), INTERVAL 60 HOUR), 'wangwu','蓄电池 12V×2','TKT-SIM-2026-0024','closed','已更换电池',
   DATE_SUB(NOW(), INTERVAL 72 HOUR), DATE_SUB(NOW(), INTERVAL 55 HOUR), 'ops-admin','wangwu',0),
  ('FLT-SIM-005','SIM-NET-SW-SH01-03','接入交换机-SH01-01','network','hardware','critical','模块GiEthernet0/12端口故障',
   DATE_SUB(NOW(), INTERVAL 12 HOUR), NULL, NULL, NULL,'TKT-SIM-2026-0005','repairing','更换光模块测试中',
   DATE_SUB(NOW(), INTERVAL 12 HOUR), NOW(), 'ops-admin','lisi',0),
  ('FLT-SIM-006','SIM-DH-GW-SH0108','动环网关-上海一号-08','donghuan','hardware','major','水浸探头传感器失效',
   DATE_SUB(NOW(), INTERVAL 48 HOUR), DATE_SUB(NOW(), INTERVAL 42 HOUR), 'wangwu','水浸探头×1','TKT-SIM-2026-0003','closed','更换探头后恢复',
   DATE_SUB(NOW(), INTERVAL 48 HOUR), DATE_SUB(NOW(), INTERVAL 40 HOUR), 'ops-admin','wangwu',0),
  ('FLT-SIM-007','SIM-SRV-SH01-015','服务器-上海一号-015','device','hardware','critical','电源模块故障',
   DATE_SUB(NOW(), INTERVAL 3 HOUR), NULL, NULL, NULL,'TKT-SIM-2026-0007','open','现场确认中',
   DATE_SUB(NOW(), INTERVAL 3 HOUR), NOW(), 'ops-admin','ops-admin',0),
  ('FLT-SIM-008','SIM-NET-FW-BJ01-02','边界防火墙-BJ01-B','network','software','major','固件版本异常回退',
   DATE_SUB(NOW(), INTERVAL 60 HOUR), DATE_SUB(NOW(), INTERVAL 54 HOUR), 'lisi','固件升级包 v11.0.5','TKT-SIM-2026-0025','closed','升级完成',
   DATE_SUB(NOW(), INTERVAL 60 HOUR), DATE_SUB(NOW(), INTERVAL 50 HOUR), 'ops-admin','lisi',0),
  ('FLT-SIM-009','SIM-SRV-BJ01-011','服务器-北京一号-011','device','hardware','warning','风扇转速异常',
   DATE_SUB(NOW(), INTERVAL 8 HOUR), NULL, 'wangwu', NULL, NULL, 'open','观察中',
   DATE_SUB(NOW(), INTERVAL 8 HOUR), NOW(), 'ops-admin','wangwu',0),
  ('FLT-SIM-010','SIM-SEC-BST-BJ01','堡垒机-BJ01','security','software','major','SSH连接池耗尽',
   DATE_SUB(NOW(), INTERVAL 96 HOUR), DATE_SUB(NOW(), INTERVAL 92 HOUR), 'lisi','堡垒机补丁包','TKT-SIM-2026-0026','closed','扩容连接池至4096',
   DATE_SUB(NOW(), INTERVAL 96 HOUR), DATE_SUB(NOW(), INTERVAL 90 HOUR), 'ops-admin','lisi',0),
  ('FLT-SIM-011','SIM-CMP-HST-BJ01-02','算力宿主-北京一号-02','compute','hardware','major','内存DIMM槽位B2告警',
   DATE_SUB(NOW(), INTERVAL 24 HOUR), NULL, 'lisi','DDR4 32GB ECC ×1','TKT-SIM-2026-0027','repairing','等待备件送达',
   DATE_SUB(NOW(), INTERVAL 24 HOUR), NOW(), 'ops-admin','lisi',0),
  ('FLT-SIM-012','SIM-STO-INSP-SH01-02','浪潮 AS5000-SH01-B','storage','other','info','固件版本低于推荐',
   DATE_SUB(NOW(), INTERVAL 120 HOUR), DATE_SUB(NOW(), INTERVAL 110 HOUR), 'wangwu','固件包 v3.6.2','TKT-SIM-2026-0028','closed','已升级',
   DATE_SUB(NOW(), INTERVAL 120 HOUR), DATE_SUB(NOW(), INTERVAL 105 HOUR), 'ops-admin','wangwu',0),
  ('FLT-SIM-013','SIM-DH-GW-BJ0104','动环网关-北京一号-04','donghuan','hardware','critical','烟雾传感器报警',
   DATE_SUB(NOW(), INTERVAL 1 HOUR), NULL, NULL, NULL, NULL, 'open','现场核查中',
   DATE_SUB(NOW(), INTERVAL 1 HOUR), NOW(), 'ops-admin','ops-admin',0),
  ('FLT-SIM-014','SIM-NET-SW-BJ01-02','核心交换机-BJ01-B','network','hardware','warning','风扇转速高于阈值',
   DATE_SUB(NOW(), INTERVAL 16 HOUR), NULL, 'lisi', NULL, NULL, 'repairing','检查滤网及清洁',
   DATE_SUB(NOW(), INTERVAL 16 HOUR), NOW(), 'ops-admin','lisi',0),
  ('FLT-SIM-015','SIM-SRV-BJ01-053','服务器-北京一号-053','device','software','warning','磁盘空间告警',
   DATE_SUB(NOW(), INTERVAL 24 HOUR), DATE_SUB(NOW(), INTERVAL 20 HOUR), 'wangwu', NULL, NULL, 'closed','清理日志后恢复',
   DATE_SUB(NOW(), INTERVAL 24 HOUR), DATE_SUB(NOW(), INTERVAL 19 HOUR), 'ops-admin','wangwu',0),
  ('FLT-SIM-016','SIM-STO-HW-SH01-02','华为 OceanStor-SH01-B','storage','hardware','warning','磁盘slot07 SMART预警',
   DATE_SUB(NOW(), INTERVAL 20 HOUR), NULL, NULL, NULL, NULL, 'open','评估风险',
   DATE_SUB(NOW(), INTERVAL 20 HOUR), NOW(), 'ops-admin','ops-admin',0),
  ('FLT-SIM-017','SIM-DH-UPS-SH01-1','UPS电源-SH01-主','power','hardware','critical','市电输入中断3秒',
   DATE_SUB(NOW(), INTERVAL 4 HOUR), DATE_SUB(NOW(), INTERVAL 3 HOUR), 'wangwu', NULL, NULL, 'closed','UPS自动切换成功',
   DATE_SUB(NOW(), INTERVAL 4 HOUR), DATE_SUB(NOW(), INTERVAL 3 HOUR), 'ops-admin','wangwu',0),
  ('FLT-SIM-018','SIM-NET-RTR-BJ01-01','出口路由器-BJ01-01','network','software','warning','OSPF邻居频繁抖动',
   DATE_SUB(NOW(), INTERVAL 14 HOUR), NULL, 'lisi', NULL, NULL, 'repairing','定位链路质量问题',
   DATE_SUB(NOW(), INTERVAL 14 HOUR), NOW(), 'ops-admin','lisi',0),
  ('FLT-SIM-019','SIM-SRV-SH01-054','服务器-上海一号-054','device','software','warning','风扇告警已自愈',
   DATE_SUB(NOW(), INTERVAL 48 HOUR), DATE_SUB(NOW(), INTERVAL 46 HOUR), 'system', NULL, NULL, 'closed','风扇自动恢复转速',
   DATE_SUB(NOW(), INTERVAL 48 HOUR), DATE_SUB(NOW(), INTERVAL 46 HOUR), 'system','system',0),
  ('FLT-SIM-020','SIM-CMP-HST-SH01-05','算力宿主-上海一号-05','compute','hardware','major','GPU显存ECC错误',
   DATE_SUB(NOW(), INTERVAL 6 HOUR), NULL, NULL, NULL, NULL, 'open','等待厂家支持',
   DATE_SUB(NOW(), INTERVAL 6 HOUR), NOW(), 'ops-admin','ops-admin',0),
  ('FLT-SIM-021','SIM-SEC-IDS-BJ01','IDS入侵检测-BJ01','security','software','warning','规则库更新超时',
   DATE_SUB(NOW(), INTERVAL 18 HOUR), DATE_SUB(NOW(), INTERVAL 17 HOUR), 'wangwu', NULL, NULL, 'closed','手动触发更新成功',
   DATE_SUB(NOW(), INTERVAL 18 HOUR), DATE_SUB(NOW(), INTERVAL 17 HOUR), 'ops-admin','wangwu',0),
  ('FLT-SIM-022','SIM-NET-SW-SH01-06','接入交换机-SH01-04','network','hardware','warning','电源A负载异常',
   DATE_SUB(NOW(), INTERVAL 30 HOUR), DATE_SUB(NOW(), INTERVAL 28 HOUR), 'lisi', NULL, NULL, 'closed','检查电源输出正常，可能瞬态',
   DATE_SUB(NOW(), INTERVAL 30 HOUR), DATE_SUB(NOW(), INTERVAL 28 HOUR), 'ops-admin','lisi',0),
  ('FLT-SIM-023','SIM-STO-EMC-BJ01-01','EMC VMAX-BJ01-A','storage','software','major','存储池性能下降告警',
   DATE_SUB(NOW(), INTERVAL 26 HOUR), NULL, 'wangwu', NULL, NULL, 'repairing','IO延迟偏高，排查中',
   DATE_SUB(NOW(), INTERVAL 26 HOUR), NOW(), 'ops-admin','wangwu',0),
  ('FLT-SIM-024','SIM-DH-GW-BJ0107','动环网关-北京一号-07','donghuan','hardware','critical','机柜掉电-动环网关失联',
   DATE_SUB(NOW(), INTERVAL 6 HOUR), DATE_SUB(NOW(), INTERVAL 5 HOUR), 'wangwu', NULL,'TKT-SIM-2026-0001','closed','恢复市电后动环网关自动上线',
   DATE_SUB(NOW(), INTERVAL 6 HOUR), DATE_SUB(NOW(), INTERVAL 5 HOUR), 'ops-admin','wangwu',0),
  ('FLT-SIM-025','SIM-NET-FW-SH01-01','边界防火墙-SH01-A','network','other','info','安全策略命中高峰',
   DATE_SUB(NOW(), INTERVAL 72 HOUR), DATE_SUB(NOW(), INTERVAL 71 HOUR), 'system', NULL, NULL, 'closed','业务高峰，无需处理',
   DATE_SUB(NOW(), INTERVAL 72 HOUR), DATE_SUB(NOW(), INTERVAL 71 HOUR), 'system','system',0);
-- ---------------------------------------------------------------------------
-- 10. 动环点位 ops_donghuan_point
--     每机柜 5 个点（温/湿/水/烟/门）× 30 机柜 = 150 条
--     再加部分 UPS 电源点位 → 约 170 条
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit, value_num, collect_time, status,
   create_time, update_time, deleted)
SELECT
  CONCAT('SIM-DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('temp-', d.code, LPAD(n,2,'0')),
  CONCAT('温度传感器-', d.city, '-CAB', LPAD(n,2,'0')),
  'temperature', '℃',
  CASE WHEN CONCAT(d.code, LPAD(n,2,'0')) = 'BJ0107' THEN 31.0
       WHEN CONCAT(d.code, LPAD(n,2,'0')) = 'BJ0107' THEN 31.0
       ELSE 22 + MOD(CRC32(CONCAT(d.code,n)), 8) END,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(d.code,n)), 3) MINUTE), 1,
  NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city UNION ALL SELECT 'SH01','上海一号') d
CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums;

INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit, value_num, collect_time, status,
   create_time, update_time, deleted)
SELECT
  CONCAT('SIM-DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('hum-', d.code, LPAD(n,2,'0')),
  CONCAT('湿度传感器-', d.city, '-CAB', LPAD(n,2,'0')),
  'humidity', '%',
  CASE WHEN CONCAT(d.code, LPAD(n,2,'0')) IN ('BJ0103','SH0111') THEN 22.1
       WHEN CONCAT(d.code, LPAD(n,2,'0')) = 'SH0110' THEN 78.2
       ELSE 35 + MOD(CRC32(CONCAT('h',d.code,n)), 25) END,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT('h',d.code,n)), 3) MINUTE), 1,
  NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city UNION ALL SELECT 'SH01','上海一号') d
CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums;

INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit, value_num, value_text, collect_time, status,
   create_time, update_time, deleted)
SELECT
  CONCAT('SIM-DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('water-', d.code, LPAD(n,2,'0')),
  CONCAT('水浸传感器-', d.city, '-CAB', LPAD(n,2,'0')),
  'water', '',
  CASE WHEN CONCAT(d.code, LPAD(n,2,'0')) = 'SH0108' THEN 1.0 ELSE 0.0 END,
  CASE WHEN CONCAT(d.code, LPAD(n,2,'0')) = 'SH0108' THEN '告警' ELSE '正常' END,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT('w',d.code,n)), 5) MINUTE), 1,
  NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city UNION ALL SELECT 'SH01','上海一号') d
CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums;

INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit, value_num, value_text, collect_time, status,
   create_time, update_time, deleted)
SELECT
  CONCAT('SIM-DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('smoke-', d.code, LPAD(n,2,'0')),
  CONCAT('烟雾传感器-', d.city, '-CAB', LPAD(n,2,'0')),
  'smoke', '',
  CASE WHEN CONCAT(d.code, LPAD(n,2,'0')) = 'BJ0104' THEN 1.0 ELSE 0.0 END,
  CASE WHEN CONCAT(d.code, LPAD(n,2,'0')) = 'BJ0104' THEN '告警' ELSE '正常' END,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT('s',d.code,n)), 5) MINUTE), 1,
  NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city UNION ALL SELECT 'SH01','上海一号') d
CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums;

INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit, value_num, value_text, collect_time, status,
   create_time, update_time, deleted)
SELECT
  CONCAT('SIM-DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('door-', d.code, LPAD(n,2,'0')),
  CONCAT('门磁传感器-', d.city, '-CAB', LPAD(n,2,'0')),
  'door', '',
  0.0, '关闭',
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT('dr',d.code,n)), 5) MINUTE), 1,
  NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city UNION ALL SELECT 'SH01','上海一号') d
CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums;

-- UPS 电源点位（电压/电流/功率 × 每台 UPS）
INSERT IGNORE INTO ops_donghuan_point
  (asset_id, point_code, point_name, point_type, unit, value_num, collect_time, status,
   create_time, update_time, deleted)
VALUES
  ('SIM-DH-UPS-BJ01-1','pw-volt-A-BJ01-1','UPS-A相电压-BJ01主','voltage','V',220.5,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-1','pw-curr-A-BJ01-1','UPS-A相电流-BJ01主','current','A',45.2,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-1','pw-pow-BJ01-1','UPS输出功率-BJ01主','power','kW',8.6,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-1','pw-load-BJ01-1','UPS负载率-BJ01主','power','%',72.5,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-2','pw-volt-A-BJ01-2','UPS-A相电压-BJ01备','voltage','V',220.1,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-2','pw-curr-A-BJ01-2','UPS-A相电流-BJ01备','current','A',44.1,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-2','pw-load-BJ01-2','UPS负载率-BJ01备','power','%',71.2,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-3','pw-volt-A-BJ01-3','UPS-A相电压-BJ01-3','voltage','V',221.0,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-3','pw-curr-A-BJ01-3','UPS-A相电流-BJ01-3','current','A',52.3,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-3','pw-load-BJ01-3','UPS负载率-BJ01-3','power','%',87.4,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-BJ01-4','pw-load-BJ01-4','UPS负载率-BJ01-4','power','%',65.8,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-SH01-1','pw-volt-A-SH01-1','UPS-A相电压-SH01主','voltage','V',219.8,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-SH01-1','pw-curr-A-SH01-1','UPS-A相电流-SH01主','current','A',42.5,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-SH01-1','pw-load-SH01-1','UPS负载率-SH01主','power','%',68.5,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-SH01-2','pw-load-SH01-2','UPS负载率-SH01备','power','%',85.2,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-SH01-3','pw-load-SH01-3','UPS负载率-SH01-3','power','%',45.0,NOW(),1,NOW(),NOW(),0),
  ('SIM-DH-UPS-SH01-4','pw-load-SH01-4','UPS负载率-SH01-4','power','%',62.1,NOW(),1,NOW(),NOW(),0);
-- ---------------------------------------------------------------------------
-- 11. 配电回路 ops_donghuan_power
--     利用 018 扩展字段 circuit_type / rated_current / rated_power / redundancy_group / phase / parent_asset_id / location_cabinet
--     每机柜 2-3 条回路 × 30 机柜 + UPS 回路 = 120+ 条
-- ---------------------------------------------------------------------------

-- 11.1 每机柜 PDU 回路（AC 输入 + UPS 输出 + 备用回路）× 30 机柜
INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit, voltage, current_value, load_rate,
   battery_count, battery_health, inspect_time, status, create_time, update_time, deleted)
SELECT
  CONCAT('SIM-DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('PDU-INPUT-', d.code, LPAD(n,2,'0')),
  CONCAT('PDU输入回路-', d.city, '-', LPAD(n,2,'0')),
  NULL, 220.0, 30 + MOD(CRC32(CONCAT(d.code,'p',n)), 40),
  40 + MOD(CRC32(CONCAT(d.code,'p',n)), 40),
  NULL, NULL,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(d.code,'p',n)), 12) HOUR),
  1, NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city UNION ALL SELECT 'SH01','上海一号') d
CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums;

INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit, voltage, current_value, load_rate,
   battery_count, battery_health, inspect_time, status, create_time, update_time, deleted)
SELECT
  CONCAT('SIM-DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('PDU-UPS-OUT-', d.code, LPAD(n,2,'0')),
  CONCAT('PDU UPS输出-', d.city, '-', LPAD(n,2,'0')),
  CONCAT('PDU-INPUT-', d.code, LPAD(n,2,'0')),
  220.0, 25 + MOD(CRC32(CONCAT(d.code,'u',n)), 35),
  35 + MOD(CRC32(CONCAT(d.code,'u',n)), 35),
  NULL, NULL,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(d.code,'u',n)), 12) HOUR),
  1, NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city UNION ALL SELECT 'SH01','上海一号') d
CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums;

INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit, voltage, current_value, load_rate,
   battery_count, battery_health, inspect_time, status, create_time, update_time, deleted)
SELECT
  CONCAT('SIM-DH-GW-', d.code, LPAD(n,2,'0')),
  CONCAT('PDU-BK-', d.code, LPAD(n,2,'0')),
  CONCAT('PDU备用回路-', d.city, '-', LPAD(n,2,'0')),
  CONCAT('PDU-INPUT-', d.code, LPAD(n,2,'0')),
  220.0, 5 + MOD(CRC32(CONCAT(d.code,'b',n)), 15),
  15 + MOD(CRC32(CONCAT(d.code,'b',n)), 20),
  NULL, NULL,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(d.code,'b',n)), 12) HOUR),
  1, NOW(), NOW(), 0
FROM
  (SELECT 'BJ01' AS code, '北京一号' AS city UNION ALL SELECT 'SH01','上海一号') d
CROSS JOIN (SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15) nums;

-- 11.2 UPS 回路（每个 UPS 3-4 回路，含 circuit_type / phase / 018 扩展字段）
INSERT IGNORE INTO ops_donghuan_power
  (asset_id, circuit_code, circuit_name, parent_circuit, voltage, current_value, load_rate,
   battery_count, battery_health, inspect_time, status, create_time, update_time, deleted,
   circuit_type, rated_current, rated_power, redundancy_group, phase, parent_asset_id, location_cabinet)
VALUES
  -- BJ01 UPS-主
  ('SIM-DH-UPS-BJ01-1','AC-IN-BJ01-1','UPS市电输入-BJ01-主',NULL,380.0,46.2,65.0,NULL,NULl,DATE_SUB(NOW(),INTERVAL 8 HOUR),1,NOW(),NOW(),0,
   'acinput',80.0,30.0,'2N','ABC',NULL,'CAB-SIMBJ0101'),
  ('SIM-DH-UPS-BJ01-1','UPS-LOOP-A-BJ01','UPS-A相内部回路','AC-IN-BJ01-1',220.0,45.2,72.5,40,98.5,DATE_SUB(NOW(),INTERVAL 8 HOUR),1,NOW(),NOW(),0,
   'ups',80.0,10.0,'2N','A','SIM-DH-UPS-BJ01-1','CAB-SIMBJ0101'),
  ('SIM-DH-UPS-BJ01-1','UPS-LOOP-B-BJ01','UPS-B相内部回路','AC-IN-BJ01-1',220.0,44.8,71.8,40,98.5,DATE_SUB(NOW(),INTERVAL 8 HOUR),1,NOW(),NOW(),0,
   'ups',80.0,10.0,'2N','B','SIM-DH-UPS-BJ01-1','CAB-SIMBJ0101'),
  ('SIM-DH-UPS-BJ01-1','UPS-LOOP-C-BJ01','UPS-C相内部回路','AC-IN-BJ01-1',220.0,46.6,73.2,40,98.5,DATE_SUB(NOW(),INTERVAL 8 HOUR),1,NOW(),NOW(),0,
   'ups',80.0,10.0,'2N','C','SIM-DH-UPS-BJ01-1','CAB-SIMBJ0101'),

  -- BJ01 UPS-备
  ('SIM-DH-UPS-BJ01-2','AC-IN-BJ01-2','UPS市电输入-BJ01-备',NULL,380.0,45.1,63.5,NULL,NULL,DATE_SUB(NOW(),INTERVAL 8 HOUR),1,NOW(),NOW(),0,
   'acinput',80.0,30.0,'2N','ABC',NULL,'CAB-SIMBJ0101'),
  ('SIM-DH-UPS-BJ01-2','UPS-OUT-BJ01-2','UPS总输出-BJ01-备','AC-IN-BJ01-2',380.0,44.1,71.2,40,97.8,DATE_SUB(NOW(),INTERVAL 8 HOUR),1,NOW(),NOW(),0,
   'ups',80.0,30.0,'2N','ABC','SIM-DH-UPS-BJ01-2','CAB-SIMBJ0101'),

  -- BJ01 UPS-3（单一）
  ('SIM-DH-UPS-BJ01-3','AC-IN-BJ01-3','UPS市电输入-BJ01-3',NULL,220.0,55.0,87.4,NULL,NULL,DATE_SUB(NOW(),INTERVAL 6 HOUR),1,NOW(),NOW(),0,
   'acinput',63.0,15.0,'A','ABC',NULL,'CAB-SIMBJ0106'),
  ('SIM-DH-UPS-BJ01-3','UPS-OUT-BJ01-3','UPS总输出-BJ01-3','AC-IN-BJ01-3',220.0,52.3,87.4,32,95.0,DATE_SUB(NOW(),INTERVAL 6 HOUR),1,NOW(),NOW(),0,
   'ups',63.0,15.0,'A','ABC','SIM-DH-UPS-BJ01-3','CAB-SIMBJ0106'),
  ('SIM-DH-UPS-BJ01-3','PDU-DIST-BJ01-3','PDU配电-BJ01-3','UPS-OUT-BJ01-3',220.0,48.0,76.2,NULL,NULL,DATE_SUB(NOW(),INTERVAL 6 HOUR),1,NOW(),NOW(),0,
   'dist',63.0,15.0,'A','ABC','SIM-DH-UPS-BJ01-3','CAB-SIMBJ0106'),

  -- BJ01 UPS-4（PDU 配电 + 备用）
  ('SIM-DH-UPS-BJ01-4','AC-IN-BJ01-4','UPS市电输入-BJ01-4',NULL,380.0,35.2,58.7,NULL,NULL,DATE_SUB(NOW(),INTERVAL 10 HOUR),1,NOW(),NOW(),0,
   'acinput',63.0,15.0,'A','ABC',NULL,'CAB-SIMBJ0111'),
  ('SIM-DH-UPS-BJ01-4','UPS-OUT-BJ01-4','UPS总输出-BJ01-4','AC-IN-BJ01-4',380.0,33.5,65.8,32,99.0,DATE_SUB(NOW(),INTERVAL 10 HOUR),1,NOW(),NOW(),0,
   'ups',63.0,15.0,'A','ABC','SIM-DH-UPS-BJ01-4','CAB-SIMBJ0111'),

  -- SH01 UPS-主
  ('SIM-DH-UPS-SH01-1','AC-IN-SH01-1','UPS市电输入-SH01-主',NULL,380.0,42.8,58.5,NULL,NULL,DATE_SUB(NOW(),INTERVAL 4 HOUR),1,NOW(),NOW(),0,
   'acinput',80.0,30.0,'2N','ABC',NULL,'CAB-SIMSH0101'),
  ('SIM-DH-UPS-SH01-1','UPS-OUT-SH01-1','UPS总输出-SH01-主','AC-IN-SH01-1',380.0,42.5,68.5,40,97.2,DATE_SUB(NOW(),INTERVAL 4 HOUR),1,NOW(),NOW(),0,
   'ups',80.0,30.0,'2N','ABC','SIM-DH-UPS-SH01-1','CAB-SIMSH0101'),

  -- SH01 UPS-备
  ('SIM-DH-UPS-SH01-2','AC-IN-SH01-2','UPS市电输入-SH01-备',NULL,380.0,51.0,78.2,NULL,NULL,DATE_SUB(NOW(),INTERVAL 4 HOUR),1,NOW(),NOW(),0,
   'acinput',80.0,30.0,'2N','ABC',NULL,'CAB-SIMSH0101'),
  ('SIM-DH-UPS-SH01-2','UPS-OUT-SH01-2','UPS总输出-SH01-备','AC-IN-SH01-2',380.0,49.8,85.2,40,97.5,DATE_SUB(NOW(),INTERVAL 4 HOUR),1,NOW(),NOW(),0,
   'ups',80.0,30.0,'2N','ABC','SIM-DH-UPS-SH01-2','CAB-SIMSH0101'),
  ('SIM-DH-UPS-SH01-2','PDU-DIST-SH01-2','PDU配电-SH01-备','UPS-OUT-SH01-2',220.0,48.2,78.0,NULL,NULL,DATE_SUB(NOW(),INTERVAL 4 HOUR),1,NOW(),NOW(),0,
   'dist',80.0,30.0,'2N','ABC','SIM-DH-UPS-SH01-2','CAB-SIMSH0101'),

  -- SH01 UPS-3
  ('SIM-DH-UPS-SH01-3','AC-IN-SH01-3','UPS市电输入-SH01-3',NULL,220.0,25.0,45.0,NULL,NULL,DATE_SUB(NOW(),INTERVAL 12 HOUR),1,NOW(),NOW(),0,
   'acinput',50.0,10.0,'A','ABC',NULL,'CAB-SIMSH0106'),
  ('SIM-DH-UPS-SH01-3','UPS-OUT-SH01-3','UPS总输出-SH01-3','AC-IN-SH01-3',220.0,22.5,45.0,16,100.0,DATE_SUB(NOW(),INTERVAL 12 HOUR),1,NOW(),NOW(),0,
   'ups',50.0,10.0,'A','ABC','SIM-DH-UPS-SH01-3','CAB-SIMSH0106'),

  -- SH01 UPS-4
  ('SIM-DH-UPS-SH01-4','AC-IN-SH01-4','UPS市电输入-SH01-4',NULL,220.0,35.2,62.1,NULL,NULL,DATE_SUB(NOW(),INTERVAL 10 HOUR),1,NOW(),NOW(),0,
   'acinput',63.0,15.0,'A','ABC',NULL,'CAB-SIMSH0111'),
  ('SIM-DH-UPS-SH01-4','UPS-OUT-SH01-4','UPS总输出-SH01-4','AC-IN-SH01-4',220.0,34.2,62.1,32,96.5,DATE_SUB(NOW(),INTERVAL 10 HOUR),1,NOW(),NOW(),0,
   'ups',63.0,15.0,'A','ABC','SIM-DH-UPS-SH01-4','CAB-SIMSH0111'),
  ('SIM-DH-UPS-SH01-4','GEN-BK-SH01-4','柴油发电机备用回路','UPS-OUT-SH01-4',380.0,0,0.0,NULL,NULL,DATE_SUB(NOW(),INTERVAL 24 HOUR),1,NOW(),NOW(),0,
   'gen',200.0,80.0,'BK','ABC','SIM-DH-UPS-SH01-4','CAB-SIMSH0111');
-- ---------------------------------------------------------------------------
-- 12. 存储池 ops_storage_pool（30 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_storage_pool
  (asset_id, pool_id, pool_name, total_gb, used_gb, used_rate, status, collect_time,
   create_time, update_time, deleted)
VALUES
  -- 华为 OceanStor
  ('SIM-STO-HW-BJ01-01','Pool-01','生产数据池-BJ01-A',   81920.0, 65000.0, 79.35,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-BJ01-01','Pool-02','VMware池-BJ01-A',     40960.0, 36850.0, 89.96,'warning',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-BJ01-01','Pool-03','备份池-BJ01-A',       163840.0, 105000.0, 64.08,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-BJ01-01','Pool-04','归档池-BJ01-A',       327680.0, 178000.0, 54.32,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-BJ01-02','Pool-01','生产数据池-BJ01-B',   81920.0, 58000.0, 70.80,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-BJ01-02','Pool-02','备份池-BJ01-B',       163840.0, 112000.0, 68.36,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-SH01-01','Pool-01','生产数据池-SH01-A',   81920.0, 64000.0, 78.12,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-SH01-01','Pool-02','VMware池-SH01-A',     40960.0, 36920.0, 90.14,'critical',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-SH01-02','Pool-01','生产数据池-SH01-B',   81920.0, 55000.0, 67.14,'normal',NOW(),NOW(),NOW(),0),

  -- EMC VMAX
  ('SIM-STO-EMC-BJ01-01','pool-production','生产池-BJ01', 122880.0, 108000.0, 87.89,'warning',NOW(),NOW(),NOW(),0),
  ('SIM-STO-EMC-BJ01-01','pool-recovery','灾备池-BJ01',   61440.0, 25000.0, 40.69,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-EMC-BJ01-02','pool-production','生产池-BJ01-B',122880.0, 110300.0,89.76,'warning',NOW(),NOW(),NOW(),0),
  ('SIM-STO-EMC-BJ01-02','pool-testing','测试池-BJ01',    30720.0, 22000.0, 71.61,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-EMC-SH01-01','pool-production','生产池-SH01', 122880.0, 109000.0, 88.70,'warning',NOW(),NOW(),NOW(),0),
  ('SIM-STO-EMC-SH01-01','pool-archive','归档池-SH01',    245760.0, 186800.0, 76.01,'normal',NOW(),NOW(),NOW(),0),

  -- Inspur AS5000
  ('SIM-STO-INSP-BJ01-01','data-pool-01','数据池-BJ01-A', 61440.0, 55500.0, 90.33,'critical',NOW(),NOW(),NOW(),0),
  ('SIM-STO-INSP-BJ01-01','data-pool-02','数据库池-BJ01', 30720.0, 22600.0, 73.57,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-INSP-SH01-01','data-pool-01','数据池-SH01-A', 61440.0, 45800.0, 74.55,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-INSP-SH01-01','data-pool-02','VM池-SH01-A',   40960.0, 29400.0, 71.78,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-INSP-SH01-02','data-pool-01','数据池-SH01-B', 61440.0, 53200.0, 86.59,'normal',NOW(),NOW(),NOW(),0),

  -- 华为 OceanStor 额外池
  ('SIM-STO-HW-BJ01-01','Pool-05','日志池-BJ01-A',        20480.0, 12300.0, 60.06,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-SH01-01','Pool-03','备份池-SH01-A',       163840.0, 102000.0, 62.26,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-HW-SH01-02','Pool-02','VMware池-SH01-B',      40960.0, 28600.0, 69.82,'normal',NOW(),NOW(),NOW(),0),

  -- EMC VMAX 额外池
  ('SIM-STO-EMC-BJ01-01','pool-testing','测试池-BJ01-A',  30720.0, 21000.0, 68.36,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-EMC-SH01-01','pool-recovery','灾备池-SH01',   61440.0, 27000.0, 43.94,'normal',NOW(),NOW(),NOW(),0),

  -- Inspur AS5000 额外池
  ('SIM-STO-INSP-BJ01-01','data-pool-03','备份池-BJ01-A', 81920.0, 43200.0, 52.73,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-INSP-SH01-02','data-pool-02','备份池-SH01-B', 81920.0, 50600.0, 61.77,'normal',NOW(),NOW(),NOW(),0),

  -- 跨存储池统一（凑满 30 条）
  ('SIM-STO-HW-BJ01-02','Pool-03','日志池-BJ01-B',        20480.0, 14200.0, 69.33,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-EMC-BJ01-02','pool-recovery','灾备池-BJ01-B',  61440.0, 28500.0, 46.39,'normal',NOW(),NOW(),NOW(),0),
  ('SIM-STO-INSP-SH01-02','data-pool-03','日志池-SH01-B', 20480.0, 10500.0, 51.27,'normal',NOW(),NOW(),NOW(),0);

-- ---------------------------------------------------------------------------
-- 13. 存储磁盘 ops_storage_disk（每台存储 24 盘 × 10 = 240 条）
--     health_status: ok 95% / warning 3% / failed 2%
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_storage_disk
  (asset_id, slot, disk_type, capacity_gb, health_status, serial_number, collect_time,
   create_time, update_time, deleted)
SELECT
  st.asset_id,
  CONCAT('slot', LPAD(n, 2, '0')),
  CASE WHEN MOD(n, 3) = 0 THEN 'SSD' ELSE 'SAS' END,
  CASE WHEN MOD(n, 3) = 0 THEN 1920.0 ELSE 7680.0 END,
  -- 故障磁盘：BJ01-A slot05 / SH01-A slot12；预警：若干
  CASE WHEN st.asset_id = 'SIM-STO-HW-BJ01-01' AND n = 5 THEN 'failed'
       WHEN st.asset_id = 'SIM-STO-EMC-SH01-01' AND n = 12 THEN 'failed'
       WHEN MOD(CRC32(CONCAT(st.asset_id, n)), 50) < 1 THEN 'warning'
       WHEN MOD(CRC32(CONCAT(st.asset_id, n)), 100) < 3 THEN 'warning'
       ELSE 'ok' END,
  CONCAT('DISK-', st.asset_id, '-', LPAD(n, 3, '0'), '-SN-', LEFT(MD5(CONCAT(st.asset_id, n, 'sim')), 12)),
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(st.asset_id, n)), 3) MINUTE),
  NOW(), NOW(), 0
FROM
  (SELECT 'SIM-STO-HW-BJ01-01' AS asset_id UNION ALL SELECT 'SIM-STO-HW-BJ01-02'
   UNION ALL SELECT 'SIM-STO-HW-SH01-01' UNION ALL SELECT 'SIM-STO-HW-SH01-02'
   UNION ALL SELECT 'SIM-STO-EMC-BJ01-01' UNION ALL SELECT 'SIM-STO-EMC-BJ01-02'
   UNION ALL SELECT 'SIM-STO-EMC-SH01-01'
   UNION ALL SELECT 'SIM-STO-INSP-BJ01-01' UNION ALL SELECT 'SIM-STO-INSP-SH01-01'
   UNION ALL SELECT 'SIM-STO-INSP-SH01-02') st
CROSS JOIN (SELECT n FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16 UNION ALL
  SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20 UNION ALL
  SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24
) disks) d;
-- ---------------------------------------------------------------------------
-- 14. 网络节点 ops_network_node（从资产投影中提取 network 域）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_network_node
  (asset_id, asset_name, node_type, management_ip, vendor, model, firmware, status,
   uptime_sec, collect_time, create_time, update_time)
SELECT
  a.asset_id, a.asset_name,
  CASE WHEN a.asset_id LIKE 'SIM-NET-SW-%' THEN 'switch'
       WHEN a.asset_id LIKE 'SIM-NET-RTR-%' THEN 'router'
       WHEN a.asset_id LIKE 'SIM-NET-FW-%' THEN 'firewall' END,
  CONCAT('10.', SUBSTRING(a.asset_id, 11, 3), '.0.', MOD(CRC32(a.asset_id), 254) + 1),
  CASE WHEN a.asset_id LIKE 'SIM-NET-SW-%' OR a.asset_id LIKE 'SIM-NET-RTR-%' THEN 'Cisco'
       WHEN a.asset_id LIKE 'SIM-NET-FW-%' THEN 'PaloAlto' END,
  CASE WHEN a.asset_id LIKE '%-CORE-%' OR a.asset_name LIKE '%核心%' THEN 'C9500-48Y4C'
       WHEN a.asset_id LIKE 'SIM-NET-SW-%' THEN 'C9200-48P'
       WHEN a.asset_id LIKE 'SIM-NET-RTR-%' THEN 'ASR1002-X'
       WHEN a.asset_id LIKE 'SIM-NET-FW-%' THEN 'PA-5260' END,
  CASE WHEN a.asset_id LIKE 'SIM-NET-SW-%' OR a.asset_id LIKE 'SIM-NET-RTR-%' THEN 'IOS-XE-17.9.2'
       WHEN a.asset_id LIKE 'SIM-NET-FW-%' THEN 'PAN-OS-11.0.3' END,
  CASE WHEN a.asset_id = 'SIM-NET-SW-SH01-03' THEN 'down'
       ELSE 'up' END,
  MOD(CRC32(a.asset_id), 9000000),
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(a.asset_id), 5) MINUTE),
  NOW(), NOW()
FROM ops_asset_ref a
WHERE a.asset_type = 'device' AND a.asset_id LIKE 'SIM-NET-%' AND a.deleted = 0;

-- ---------------------------------------------------------------------------
-- 15. 网络端口 ops_network_port
--     每交换机/路由器 48-96 端口 × 20 节点 ≈ 1200-1920，再加防火墙
--     目标 1500+，admin/oper_status / speed / in/out_octets / errors
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_network_port
  (asset_id, if_index, port_name, port_type, admin_status, oper_status, speed_mbps,
   in_octets, out_octets, in_errors, out_errors, collect_time, create_time, update_time)
SELECT
  n.asset_id,
  i.n AS if_index,
  CONCAT('GiEthernet0/', i.n),
  'ge',
  -- admin_status: 部分 shutdown
  CASE WHEN MOD(i.n, 13) = 0 THEN 'down' ELSE 'up' END,
  -- oper_status: 部分 down；SH01-03 的 Gi0/12 down
  CASE WHEN n.asset_id = 'SIM-NET-SW-SH01-03' AND i.n = 12 THEN 'down'
       WHEN MOD(i.n, 13) = 0 THEN 'down'
       WHEN n.asset_id LIKE 'SIM-NET-SW-SH01-03' AND i.n <= 10 THEN 'down'
       ELSE 'up' END,
  10000,
  MOD(CRC32(CONCAT(n.asset_id, 'in', i.n)), 2000000000),
  MOD(CRC32(CONCAT(n.asset_id, 'out', i.n)), 2000000000),
  CASE WHEN n.asset_id LIKE '%FW%' AND MOD(i.n, 10) = 0 THEN MOD(CRC32(CONCAT('e', n.asset_id, i.n)), 50)
       WHEN MOD(i.n, 50) = 0 THEN 5 ELSE 0 END,
  CASE WHEN n.asset_id = 'SIM-NET-FW-BJ01-02' AND i.n = 8 THEN 3
       WHEN MOD(i.n, 60) = 0 THEN 4 ELSE 0 END,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(n.asset_id, i.n)), 5) MINUTE),
  NOW(), NOW()
FROM ops_network_node n
CROSS JOIN (SELECT n FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16 UNION ALL
  SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20 UNION ALL
  SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24 UNION ALL
  SELECT 25 UNION ALL SELECT 26 UNION ALL SELECT 27 UNION ALL SELECT 28 UNION ALL
  SELECT 29 UNION ALL SELECT 30 UNION ALL SELECT 31 UNION ALL SELECT 32 UNION ALL
  SELECT 33 UNION ALL SELECT 34 UNION ALL SELECT 35 UNION ALL SELECT 36 UNION ALL
  SELECT 37 UNION ALL SELECT 38 UNION ALL SELECT 39 UNION ALL SELECT 40 UNION ALL
  SELECT 41 UNION ALL SELECT 42 UNION ALL SELECT 43 UNION ALL SELECT 44 UNION ALL
  SELECT 45 UNION ALL SELECT 46 UNION ALL SELECT 47 UNION ALL SELECT 48
) ports) i;

-- 额外 48 端口（if_index 49-96）覆盖部分节点，达到 1920+ 端口
INSERT IGNORE INTO ops_network_port
  (asset_id, if_index, port_name, port_type, admin_status, oper_status, speed_mbps,
   in_octets, out_octets, in_errors, out_errors, collect_time, create_time, update_time)
SELECT
  n.asset_id,
  48 + i.n AS if_index,
  CONCAT('GiEthernet0/', 48 + i.n),
  'ge',
  CASE WHEN MOD(48 + i.n, 13) = 0 THEN 'down' ELSE 'up' END,
  CASE WHEN MOD(48 + i.n, 13) = 0 THEN 'down' ELSE 'up' END,
  10000,
  MOD(CRC32(CONCAT(n.asset_id, 'in2', 48 + i.n)), 2000000000),
  MOD(CRC32(CONCAT(n.asset_id, 'out2', 48 + i.n)), 2000000000),
  0, 0,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(n.asset_id, 'p', 48 + i.n)), 5) MINUTE),
  NOW(), NOW()
FROM ops_network_node n
CROSS JOIN (SELECT n FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16 UNION ALL
  SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20 UNION ALL
  SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24
) ports) i
WHERE n.node_type IN ('switch','router');
-- ---------------------------------------------------------------------------
-- 16. 网络链路 ops_network_link（Lldp 发现 + 手动补充，共 40 条）
--     link_key 用 CONCAT('fp-link-', LPAD(id,8,'0')) 占位
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_network_link
  (link_key, a_asset_id, a_port, b_asset_id, b_port, link_type, bandwidth_mbps, status,
   discover_time, create_time, update_time, deleted)
VALUES
  -- BJ01 核心互联
  (CONCAT('fp-link-', LPAD(1,8,'0')), 'SIM-NET-SW-BJ01-01', 'GiEthernet0/1', 'SIM-NET-SW-BJ01-02', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(2,8,'0')), 'SIM-NET-SW-BJ01-01', 'GiEthernet0/2', 'SIM-NET-RTR-BJ01-01', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(3,8,'0')), 'SIM-NET-SW-BJ01-02', 'GiEthernet0/2', 'SIM-NET-RTR-BJ01-02', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(4,8,'0')), 'SIM-NET-RTR-BJ01-01', 'GiEthernet0/2', 'SIM-NET-FW-BJ01-01', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(5,8,'0')), 'SIM-NET-RTR-BJ01-02', 'GiEthernet0/2', 'SIM-NET-FW-BJ01-02', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  -- BJ01 核心-接入
  (CONCAT('fp-link-', LPAD(6,8,'0')), 'SIM-NET-SW-BJ01-01', 'GiEthernet0/10', 'SIM-NET-SW-BJ01-03', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(7,8,'0')), 'SIM-NET-SW-BJ01-01', 'GiEthernet0/11', 'SIM-NET-SW-BJ01-04', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(8,8,'0')), 'SIM-NET-SW-BJ01-02', 'GiEthernet0/10', 'SIM-NET-SW-BJ01-05', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(9,8,'0')), 'SIM-NET-SW-BJ01-02', 'GiEthernet0/11', 'SIM-NET-SW-BJ01-06', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  -- BJ01 接入-服务器（部分）
  (CONCAT('fp-link-', LPAD(10,8,'0')), 'SIM-NET-SW-BJ01-03', 'GiEthernet0/2', 'SIM-SRV-BJ01-001', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(11,8,'0')), 'SIM-NET-SW-BJ01-03', 'GiEthernet0/3', 'SIM-SRV-BJ01-005', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(12,8,'0')), 'SIM-NET-SW-BJ01-04', 'GiEthernet0/2', 'SIM-SRV-BJ01-015', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(13,8,'0')), 'SIM-NET-SW-BJ01-04', 'GiEthernet0/3', 'SIM-SRV-BJ01-023', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(14,8,'0')), 'SIM-NET-SW-BJ01-05', 'GiEthernet0/2', 'SIM-STO-HW-BJ01-01', 'fc0/1', 'manual', 100000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(15,8,'0')), 'SIM-NET-SW-BJ01-05', 'GiEthernet0/3', 'SIM-STO-EMC-BJ01-01', 'fc0/1', 'manual', 100000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(16,8,'0')), 'SIM-NET-SW-BJ01-06', 'GiEthernet0/2', 'SIM-CMP-HST-BJ01-01', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),

  -- SH01 核心互联
  (CONCAT('fp-link-', LPAD(17,8,'0')), 'SIM-NET-SW-SH01-01', 'GiEthernet0/1', 'SIM-NET-SW-SH01-02', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(18,8,'0')), 'SIM-NET-SW-SH01-01', 'GiEthernet0/2', 'SIM-NET-RTR-SH01-01', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(19,8,'0')), 'SIM-NET-SW-SH01-02', 'GiEthernet0/2', 'SIM-NET-RTR-SH01-02', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(20,8,'0')), 'SIM-NET-RTR-SH01-01', 'GiEthernet0/2', 'SIM-NET-FW-SH01-01', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(21,8,'0')), 'SIM-NET-RTR-SH01-02', 'GiEthernet0/2', 'SIM-NET-FW-SH01-02', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  -- SH01 核心-接入
  (CONCAT('fp-link-', LPAD(22,8,'0')), 'SIM-NET-SW-SH01-01', 'GiEthernet0/10', 'SIM-NET-SW-SH01-03', 'GiEthernet0/1', 'lldp', 10000, 'down',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(23,8,'0')), 'SIM-NET-SW-SH01-01', 'GiEthernet0/11', 'SIM-NET-SW-SH01-04', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(24,8,'0')), 'SIM-NET-SW-SH01-02', 'GiEthernet0/10', 'SIM-NET-SW-SH01-05', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(25,8,'0')), 'SIM-NET-SW-SH01-02', 'GiEthernet0/11', 'SIM-NET-SW-SH01-06', 'GiEthernet0/1', 'lldp', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  -- SH01 接入-服务器/存储
  (CONCAT('fp-link-', LPAD(26,8,'0')), 'SIM-NET-SW-SH01-04', 'GiEthernet0/2', 'SIM-SRV-SH01-012', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(27,8,'0')), 'SIM-NET-SW-SH01-04', 'GiEthernet0/3', 'SIM-SRV-SH01-018', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(28,8,'0')), 'SIM-NET-SW-SH01-05', 'GiEthernet0/2', 'SIM-STO-HW-SH01-01', 'fc0/1', 'manual', 100000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(29,8,'0')), 'SIM-NET-SW-SH01-05', 'GiEthernet0/3', 'SIM-STO-EMC-SH01-01', 'fc0/1', 'manual', 100000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(30,8,'0')), 'SIM-NET-SW-SH01-06', 'GiEthernet0/2', 'SIM-CMP-HST-SH01-02', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),

  -- 跨机房（BJ-SH 互联）
  (CONCAT('fp-link-', LPAD(31,8,'0')), 'SIM-NET-RTR-BJ01-01', 'TenGig0/0/1', 'SIM-NET-RTR-SH01-01', 'TenGig0/0/1', 'manual', 100000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(32,8,'0')), 'SIM-NET-RTR-BJ01-02', 'TenGig0/0/1', 'SIM-NET-RTR-SH01-02', 'TenGig0/0/1', 'manual', 100000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),

  -- 防火墙-WAF/IDS
  (CONCAT('fp-link-', LPAD(33,8,'0')), 'SIM-NET-FW-BJ01-01', 'GiEthernet0/2', 'SIM-SEC-WAF-BJ01', 'GiEthernet0/1', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(34,8,'0')), 'SIM-NET-FW-BJ01-02', 'GiEthernet0/2', 'SIM-SEC-IDS-BJ01', 'GiEthernet0/1', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(35,8,'0')), 'SIM-NET-FW-SH01-01', 'GiEthernet0/2', 'SIM-SEC-WAF-SH01', 'GiEthernet0/1', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(36,8,'0')), 'SIM-NET-FW-SH01-02', 'GiEthernet0/2', 'SIM-SEC-IDS-SH01', 'GiEthernet0/1', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 30 DAY), NOW(), NOW(), 0),

  -- 接入-更多服务器（补充）
  (CONCAT('fp-link-', LPAD(37,8,'0')), 'SIM-NET-SW-BJ01-03', 'GiEthernet0/4', 'SIM-SRV-BJ01-003', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 25 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(38,8,'0')), 'SIM-NET-SW-BJ01-03', 'GiEthernet0/5', 'SIM-SRV-BJ01-007', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 25 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(39,8,'0')), 'SIM-NET-SW-SH01-04', 'GiEthernet0/4', 'SIM-SRV-SH01-004', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 25 DAY), NOW(), NOW(), 0),
  (CONCAT('fp-link-', LPAD(40,8,'0')), 'SIM-NET-SW-BJ01-06', 'GiEthernet0/3', 'SIM-CMP-HST-BJ01-03', 'bond0', 'manual', 10000, 'up',
   DATE_SUB(NOW(), INTERVAL 20 DAY), NOW(), NOW(), 0);

-- ---------------------------------------------------------------------------
-- 17. 网络配置备份 ops_network_backup（近 30 天，共 20 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_network_backup
  (asset_id, backup_time, version, content_md5, file_path, size_bytes, status, remark,
   create_time, create_by)
SELECT
  n.asset_id,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(n.asset_id, t.cnt)), 30) DAY),
  CONCAT('v', DATE_FORMAT(DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(n.asset_id, t.cnt)), 30) DAY), '%Y%m%d'), '-', t.cnt),
  CONCAT(LEFT(MD5(CONCAT(n.asset_id, t.cnt, 'backup-sim')), 32)),
  CONCAT('/ops/backup/', n.asset_id, '/', DATE_FORMAT(DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(n.asset_id, t.cnt)), 30) DAY), '%Y%m%d_%H%i%S'), '.cfg'),
  8000 + MOD(CRC32(CONCAT(n.asset_id, t.cnt)), 12000),
  'success', '自动每日备份',
  NOW(), 'backup-scheduler'
FROM ops_network_node n
JOIN (SELECT 1 AS cnt UNION ALL SELECT 2) t;
-- ---------------------------------------------------------------------------
-- 18. 安全事件 ops_security_event（30 条）
--     source_type: waf/ids/bastion/firewall
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_security_event
  (external_id, source_type, asset_id, event_type, level, src_ip, dst_ip, description,
   event_time, status, raw_json, create_time, update_time, deleted)
VALUES
  ('SEC-EVT-001','waf','SIM-SEC-WAF-BJ01','sqli_attempt','major','203.0.113.45','10.20.1.50','SQL注入尝试被拦截：payload UNION SELECT',
   DATE_SUB(NOW(), INTERVAL 30 MINUTE),'open',JSON_OBJECT('rule_id','WAF-SQLI-01','url','/api/v1/user'),NOW(),NOW(),0),
  ('SEC-EVT-002','waf','SIM-SEC-WAF-BJ01','xss_attempt','warning','198.51.100.12','10.20.1.52','XSS 脚本尝试被拦截',
   DATE_SUB(NOW(), INTERVAL 2 HOUR),'open',JSON_OBJECT('rule_id','WAF-XSS-02'),NOW(),NOW(),0),
  ('SEC-EVT-003','waf','SIM-SEC-WAF-SH01','path_traversal','major','203.0.113.88','10.30.1.55','目录遍历攻击',
   DATE_SUB(NOW(), INTERVAL 1 HOUR),'open',JSON_OBJECT('path','../../../etc/passwd'),NOW(),NOW(),0),
  ('SEC-EVT-004','waf','SIM-SEC-WAF-SH01','brute_force','critical','192.0.2.99','10.30.1.60','SSH暴力破解，已封禁',
   DATE_SUB(NOW(), INTERVAL 15 MINUTE),'open',JSON_OBJECT('attempts',120),NOW(),NOW(),0),
  ('SEC-EVT-005','ids','SIM-SEC-IDS-BJ01','port_scan','warning','185.220.101.5','10.20.0.0/24','端口扫描行为检测',
   DATE_SUB(NOW(), INTERVAL 3 HOUR),'open',JSON_OBJECT('scan_range','20-1024'),NOW(),NOW(),0),
  ('SEC-EVT-006','ids','SIM-SEC-IDS-BJ01','malware_beacon','critical','10.20.2.33','93.184.216.34','已知C2回连流量',
   DATE_SUB(NOW(), INTERVAL 45 MINUTE),'open',JSON_OBJECT('domain','malicious.example.org'),NOW(),NOW(),0),
  ('SEC-EVT-007','ids','SIM-SEC-IDS-SH01','dns_tunneling','major','10.30.5.10','8.8.8.8','疑似DNS隧道流量',
   DATE_SUB(NOW(), INTERVAL 90 MINUTE),'open',JSON_OBJECT('queries_per_min',300),NOW(),NOW(),0),
  ('SEC-EVT-008','ids','SIM-SEC-IDS-SH01','data_exfil','critical','10.30.4.88','203.0.113.77','大量向外传出可疑数据',
   DATE_SUB(NOW(), INTERVAL 1 HOUR),'open',JSON_OBJECT('bytes',1073741824),NOW(),NOW(),0),
  ('SEC-EVT-009','bastion','SIM-SEC-BST-BJ01','privilege_escalation','major','10.20.0.55','10.20.3.10','非授权提权操作：su to root',
   DATE_SUB(NOW(), INTERVAL 5 HOUR),'open',JSON_OBJECT('user','junzhang','target','root'),NOW(),NOW(),0),
  ('SEC-EVT-010','bastion','SIM-SEC-BST-BJ01','sensitive_cmd','warning','10.20.0.55','10.20.3.10','敏感命令执行：cat /etc/shadow',
   DATE_SUB(NOW(), INTERVAL 6 HOUR),'open',JSON_OBJECT('cmd','cat /etc/shadow'),NOW(),NOW(),0),
  ('SEC-EVT-011','bastion','SIM-SEC-BST-SH01','brute_force_login','major','203.0.113.22','10.30.0.20','堡垒机登录暴力破解',
   DATE_SUB(NOW(), INTERVAL 2 HOUR),'open',JSON_OBJECT('attempts',45),NOW(),NOW(),0),
  ('SEC-EVT-012','bastion','SIM-SEC-BST-SH01','off_hours_login','info','10.30.0.40','10.30.0.20','非工作时间登录操作',
   DATE_SUB(NOW(), INTERVAL 8 HOUR),'open',JSON_OBJECT('time','03:15'),NOW(),NOW(),0),
  ('SEC-EVT-013','firewall','SIM-NET-FW-BJ01-01','policy_violation','warning','10.20.1.100','172.16.2.50','违反出向策略',
   DATE_SUB(NOW(), INTERVAL 4 HOUR),'open',JSON_OBJECT('policy','DENY-OUT'),NOW(),NOW(),0),
  ('SEC-EVT-014','firewall','SIM-NET-FW-BJ01-02','high_traffic','warning','10.20.2.0/24','INTERNET','内部对外流量突增',
   DATE_SUB(NOW(), INTERVAL 3 HOUR),'open',JSON_OBJECT('bps',850000000),NOW(),NOW(),0),
  ('SEC-EVT-015','firewall','SIM-NET-FW-SH01-01','new_connection','info','203.0.113.50','10.30.1.200','陌生IP首次访问',
   DATE_SUB(NOW(), INTERVAL 30 MINUTE),'open',JSON_OBJECT('first_seen','2026-12-01'),NOW(),NOW(),0),
  ('SEC-EVT-016','waf','SIM-SEC-WAF-BJ01','cmd_injection','critical','45.33.32.156','10.20.1.80','命令注入被拦截',
   DATE_SUB(NOW(), INTERVAL 20 MINUTE),'open',JSON_OBJECT('payload','; cat /etc/passwd'),NOW(),NOW(),0),
  ('SEC-EVT-017','ids','SIM-SEC-IDS-BJ01','tls_inspection_bypass','major','10.20.3.22','203.0.113.90','疑似TLS解密绕过',
   DATE_SUB(NOW(), INTERVAL 3 HOUR),'open',JSON_OBJECT('tls_version','TLS1.0'),NOW(),NOW(),0),
  ('SEC-EVT-018','waf','SIM-SEC-WAF-SH01','api_abuse','major','198.51.100.8','10.30.1.90','API异常高频调用',
   DATE_SUB(NOW(), INTERVAL 1 HOUR),'open',JSON_OBJECT('qps',2500),NOW(),NOW(),0),
  ('SEC-EVT-019','bastion','SIM-SEC-BST-BJ01','cross_tenant','warning','10.20.0.55','10.30.0.20','跨租户访问',
   DATE_SUB(NOW(), INTERVAL 12 HOUR),'open',JSON_OBJECT('from','BJ-tenant','to','SH-tenant'),NOW(),NOW(),0),
  ('SEC-EVT-020','firewall','SIM-NET-FW-SH01-02','ddos_suspect','critical','MULTI','10.30.1.0/24','DDoS攻击检测（SYN flood）',
   DATE_SUB(NOW(), INTERVAL 10 MINUTE),'open',JSON_OBJECT('pps',250000),NOW(),NOW(),0),
  -- 已处置/忽略
  ('SEC-EVT-021','waf','SIM-SEC-WAF-BJ01','csrf_attempt','info','198.51.100.22','10.20.1.55','CSRF尝试',
   DATE_SUB(NOW(), INTERVAL 20 HOUR),'ignored',JSON_OBJECT('rule_id','WAF-CSRF-01'),NOW(),NOW(),0),
  ('SEC-EVT-022','ids','SIM-SEC-IDS-BJ01','icmp_flood','warning','192.0.2.100','10.20.0.1','ICMP flood攻击',
   DATE_SUB(NOW(), INTERVAL 18 HOUR),'closed',JSON_OBJECT('mitigated_by','firewall'),NOW(),NOW(),0),
  ('SEC-EVT-023','bastion','SIM-SEC-BST-SH01','normal_sudo','info','10.30.0.50','10.30.1.10','正常sudo操作',
   DATE_SUB(NOW(), INTERVAL 25 HOUR),'closed',JSON_OBJECT('user','wangwu'),NOW(),NOW(),0),
  ('SEC-EVT-024','firewall','SIM-NET-FW-BJ01-01','policy_change','warning','admin','fw-admin','防火墙策略变更',
   DATE_SUB(NOW(), INTERVAL 15 HOUR),'closed',JSON_OBJECT('change','新增DENY规则'),NOW(),NOW(),0),
  ('SEC-EVT-025','waf','SIM-SEC-WAF-SH01','file_upload','info','198.51.100.5','10.30.1.10','文件上传拦截',
   DATE_SUB(NOW(), INTERVAL 32 HOUR),'ignored',JSON_OBJECT('ext','.exe'),NOW(),NOW(),0),
  ('SEC-EVT-026','ids','SIM-SEC-IDS-SH01','recon_activity','info','185.220.101.20','10.30.0.0/24','侦察活动',
   DATE_SUB(NOW(), INTERVAL 40 HOUR),'closed',JSON_OBJECT('type','nmap'),NOW(),NOW(),0),
  ('SEC-EVT-027','bastion','SIM-SEC-BST-BJ01','mfa_bypass','critical','10.20.0.55','10.20.3.10','疑似MFA绕过',
   DATE_SUB(NOW(), INTERVAL 28 HOUR),'open',JSON_OBJECT('session_id','sess-2026-0128'),NOW(),NOW(),0),
  ('SEC-EVT-028','firewall','SIM-NET-FW-SH01-01','geo_block','info','203.0.113.100','BLOCKED','地理封锁命中',
   DATE_SUB(NOW(), INTERVAL 50 MINUTE),'open',JSON_OBJECT('country','CN'),NOW(),NOW(),0),
  ('SEC-EVT-029','waf','SIM-SEC-WAF-BJ01','sensitive_data','major','10.20.5.88','10.20.1.10','响应中含敏感数据',
   DATE_SUB(NOW(), INTERVAL 4 HOUR),'open',JSON_OBJECT('pattern','身份证号'),NOW(),NOW(),0),
  ('SEC-EVT-030','ids','SIM-SEC-IDS-BJ01','web_shell','critical','10.20.2.44','93.184.216.50','WebShell通信',
   DATE_SUB(NOW(), INTERVAL 35 MINUTE),'open',JSON_OBJECT('domain','c2.sim'),NOW(),NOW(),0);

-- ---------------------------------------------------------------------------
-- 19. 安全基线 ops_security_baseline
--     每防火墙/堡垒机 10 条基线，共 60 条
--     check_result: pass 70% / fail 20% / unknown 10%
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_security_baseline
  (asset_id, baseline_code, baseline_name, check_result, risk_level, detail, check_time,
   create_time, update_time, deleted)
SELECT
  a.asset_id,
  CONCAT('BL-', LPAD(b.n, 2, '0')),
  CONCAT('安全基线检查项-', b.n),
  CASE WHEN MOD(CRC32(CONCAT(a.asset_id,'bl',b.n)), 100) < 70 THEN 'pass'
       WHEN MOD(CRC32(CONCAT(a.asset_id,'bl',b.n)), 100) < 90 THEN 'fail'
       ELSE 'unknown' END,
  CASE WHEN MOD(CRC32(CONCAT(a.asset_id,'bl',b.n)), 4) = 0 THEN 'high'
       WHEN MOD(CRC32(CONCAT(a.asset_id,'bl',b.n)), 4) = 1 THEN 'medium'
       WHEN MOD(CRC32(CONCAT(a.asset_id,'bl',b.n)), 4) = 2 THEN 'low'
       ELSE 'info' END,
  CASE WHEN MOD(CRC32(CONCAT(a.asset_id,'bl',b.n)), 100) < 70 THEN '基线检查通过'
       WHEN MOD(CRC32(CONCAT(a.asset_id,'bl',b.n)), 100) < 90 THEN CONCAT('基线检查未通过，项', b.n, '需整改')
       ELSE '基线检查异常，待人工复核' END,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(a.asset_id,'bl',b.n)), 7) DAY),
  NOW(), NOW(), 0
FROM ops_asset_ref a
JOIN (SELECT n FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10
) blines) b
WHERE a.domain_code = 'security' AND a.asset_type = 'device' AND a.deleted = 0;
-- ---------------------------------------------------------------------------
-- 20. 算力节点 ops_compute_node（24 台宿主）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_compute_node
  (asset_id, asset_name, node_type, cpu_cores, cpu_usage, memory_total_gb, memory_usage,
   disk_total_gb, disk_usage, gpu_count, status, collect_time, create_time, update_time)
SELECT
  a.asset_id, a.asset_name,
  CASE WHEN MOD(CRC32(a.asset_id), 3) = 0 THEN 'baremetal' ELSE 'vm-host' END,
  CASE WHEN a.asset_id LIKE '%BJ01-0[1-2]' OR a.asset_id LIKE '%SH01-0[1-2]' THEN 64
       ELSE 32 END,
  25 + MOD(CRC32(CONCAT(a.asset_id,'cu')), 50),
  CASE WHEN a.asset_id LIKE '%BJ01-0[1-2]' OR a.asset_id LIKE '%SH01-0[1-2]' THEN 256.0
       ELSE 128.0 END,
  30 + MOD(CRC32(CONCAT(a.asset_id,'mu')), 55),
  4096.0,
  35 + MOD(CRC32(CONCAT(a.asset_id,'du')), 40),
  CASE WHEN a.asset_id IN ('SIM-CMP-HST-BJ01-01','SIM-CMP-HST-SH01-01','SIM-CMP-HST-BJ01-02','SIM-CMP-HST-SH01-02') THEN 8
       WHEN a.asset_id LIKE '%BJ01-0[1-3]' OR a.asset_id LIKE '%SH01-0[1-3]' THEN 4
       ELSE 0 END,
  CASE WHEN a.asset_id = 'SIM-CMP-HST-SH01-05' THEN 'degraded' ELSE 'running' END,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(a.asset_id,'ct')), 4) MINUTE),
  NOW(), NOW()
FROM ops_asset_ref a
WHERE a.asset_id LIKE 'SIM-CMP-HST-%' AND a.deleted = 0;

-- ---------------------------------------------------------------------------
-- 21. 虚机/容器 ops_compute_vm（约 100 个）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_compute_vm
  (vm_uuid, vm_name, host_asset_id, vm_type, cpu_cores, memory_gb, cpu_usage, status,
   collect_time, create_time, update_time, deleted)
SELECT
  CONCAT('vm-', LPAD(n.asset_idx, 6, '0')),
  CONCAT('VM-', SUBSTRING(n.host_asset_id, 11, 8), '-', LPAD(n.asset_idx, 3, '0')),
  n.host_asset_id,
  CASE WHEN MOD(n.asset_idx, 5) = 0 THEN 'container' ELSE 'vm' END,
  MOD(n.asset_idx, 8) + 2,
  CASE WHEN MOD(n.asset_idx, 5) = 0 THEN 2.0 + MOD(n.asset_idx, 3)
       ELSE 4.0 + MOD(n.asset_idx, 16) END,
  15 + MOD(CRC32(CONCAT(n.host_asset_id, n.asset_idx)), 70),
  CASE WHEN n.asset_idx = 55 THEN 'stopped' ELSE 'running' END,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(n.host_asset_id, n.asset_idx)), 5) MINUTE),
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(n.host_asset_id, n.asset_idx)), 30) DAY),
  NOW(), 0
FROM (
  SELECT h.asset_id AS host_asset_id, c.cnt AS asset_idx
  FROM ops_compute_node h
  CROSS JOIN (SELECT 1 AS cnt UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
    SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
    SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
    SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16 UNION ALL
    SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20 UNION ALL
    SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24 UNION ALL
    SELECT 25) c
) n;

-- ---------------------------------------------------------------------------
-- 22. 算力配额 ops_compute_quota（每个宿主 2-4 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_compute_quota
  (asset_id, quota_code, quota_value, used_value, unit, collect_time, create_time, update_time, deleted)
SELECT
  n.asset_id, 'cpu-cores',
  n.cpu_cores,
  MOD(CRC32(CONCAT(n.asset_id,'qc')), n.cpu_cores),
  'core', NOW(), NOW(), NOW(), 0
FROM ops_compute_node n
UNION ALL
SELECT
  n.asset_id, 'memory-gb',
  n.memory_total_gb,
  ROUND(n.memory_total_gb * n.memory_usage / 100, 1),
  'GB', NOW(), NOW(), NOW(), 0
FROM ops_compute_node n
UNION ALL
SELECT
  n.asset_id, 'gpu-count',
  n.gpu_count,
  CASE WHEN n.gpu_count > 0 THEN MOD(n.gpu_count, 4) + 1 ELSE 0 END,
  'card', NOW(), NOW(), NOW(), 0
FROM ops_compute_node n
WHERE n.gpu_count > 0;
-- ---------------------------------------------------------------------------
-- 23. 拓扑关系 ops_topology_rel（含网络 connect / 机柜 contain / 设备/存储 depend）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_topology_rel
  (src_type, src_id, dst_type, dst_id, rel_type, source,
   create_time, update_time, create_by, update_by, deleted)
SELECT 'cabinet', c.asset_id, 'device', d.asset_id, 'contain', 'manual',
       NOW(), NOW(), 'simdata', 'simdata', 0
FROM ops_asset_ref c
JOIN ops_asset_ref d ON d.cabinet_code = c.cabinet_code AND d.asset_type = 'device'
WHERE c.asset_type = 'cabinet' AND c.deleted = 0 AND d.deleted = 0
LIMIT 40;

-- 网络节点 connect（从链路表中关联）
INSERT IGNORE INTO ops_topology_rel
  (src_type, src_id, dst_type, dst_id, rel_type, source,
   create_time, update_time, create_by, update_by, deleted)
SELECT 'device', a_asset_id, 'device', b_asset_id, 'connect', 'lldp',
       NOW(), NOW(), 'simdata', 'simdata', 0
FROM ops_network_link
WHERE deleted = 0 AND link_type = 'lldp';

-- 设备-存储 depend
INSERT IGNORE INTO ops_topology_rel
  (src_type, src_id, dst_type, dst_id, rel_type, source,
   create_time, update_time, create_by, update_by, deleted)
VALUES
  ('device','SIM-STO-HW-BJ01-01','asset','CAB-SIMBJ0111','contain','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','SIM-STO-EMC-BJ01-01','asset','CAB-SIMBJ0112','contain','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','SIM-STO-INSP-BJ01-01','asset','CAB-SIMBJ0113','contain','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','SIM-STO-HW-SH01-01','asset','CAB-SIMSH0111','contain','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','SIM-STO-EMC-SH01-01','asset','CAB-SIMSH0112','contain','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','SIM-STO-INSP-SH01-01','asset','CAB-SIMSH0113','contain','manual',NOW(),NOW(),'simdata','simdata',0),

  -- 防火墙-内部网络 depend
  ('device','SIM-NET-FW-BJ01-01','device','SIM-SEC-WAF-BJ01','connect','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','SIM-NET-FW-BJ01-02','device','SIM-SEC-IDS-BJ01','connect','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','SIM-NET-FW-SH01-01','device','SIM-SEC-WAF-SH01','connect','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','SIM-NET-FW-SH01-02','device','SIM-SEC-IDS-SH01','connect','manual',NOW(),NOW(),'simdata','simdata',0),

  -- 算力-服务器 contain
  ('cabinet','SIM-CAB-BJ01-06','device','SIM-CMP-HST-BJ01-01','contain','manual',NOW(),NOW(),'simdata','simdata',0),
  ('cabinet','SIM-CAB-BJ01-11','device','SIM-CMP-HST-BJ01-03','contain','manual',NOW(),NOW(),'simdata','simdata',0),
  ('cabinet','SIM-CAB-SH01-01','device','SIM-CMP-HST-SH01-01','contain','manual',NOW(),NOW(),'simdata','simdata',0),

  -- 虚机-宿主 depend
  ('device','vm-00000001','device','SIM-CMP-HST-BJ01-01','depend','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','vm-00000002','device','SIM-CMP-HST-BJ01-01','depend','manual',NOW(),NOW(),'simdata','simdata',0),
  ('device','vm-00000026','device','SIM-CMP-HST-SH01-01','depend','manual',NOW(),NOW(),'simdata','simdata',0),

  -- 配电-UPS depend
  ('asset','SIM-DH-UPS-BJ01-1','asset','CAB-SIMBJ0101','contain','manual',NOW(),NOW(),'simdata','simdata',0),
  ('asset','SIM-DH-UPS-SH01-1','asset','CAB-SIMSH0101','contain','manual',NOW(),NOW(),'simdata','simdata',0);

-- ---------------------------------------------------------------------------
-- 24. iTop 工单关联 ops_itop_ticket_rel
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_itop_ticket_rel
  (alert_id, ticket_id, ticket_class, sync_status, create_time, update_time)
SELECT a.id, a.ticket_id, 'Incident', 'created',
       DATE_ADD(a.first_time, INTERVAL 5 MINUTE), NOW()
FROM ops_alert a WHERE a.ticket_id IS NOT NULL AND a.deleted = 0
LIMIT 15;

INSERT IGNORE INTO ops_itop_ticket_rel
  (alert_id, ticket_id, ticket_class, sync_status, create_time, update_time)
VALUES
  ((SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-005' LIMIT 1), 'TKT-SIM-2026-0002', 'Change', 'created', NOW(), NOW()),
  ((SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-023' LIMIT 1), 'TKT-SIM-2026-0012', 'Problem', 'created', NOW(), NOW()),
  ((SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-036' LIMIT 1), 'TKT-SIM-2026-0022', 'Problem', 'created', NOW(), NOW()),
  ((SELECT id FROM ops_alert WHERE alert_no = 'ALT-SIM-008' LIMIT 1), 'TKT-SIM-2026-0003', 'Incident', 'closed', NOW(), NOW());

-- ---------------------------------------------------------------------------
-- 25. 孪生同步日志 ops_twin_sync_log（近 7 天约 15 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_twin_sync_log
  (datacenter_code, request_ids, result_count, cost_ms, operator, create_time)
VALUES
  ('DC-SIMBJ01', 256, 256, 850, 'twin-sync', DATE_SUB(NOW(), INTERVAL 7 DAY)),
  ('DC-SIMSH01', 245, 245, 780, 'twin-sync', DATE_SUB(NOW(), INTERVAL 6 DAY)),
  ('DC-SIMBJ01', 260, 260, 920, 'twin-sync', DATE_SUB(NOW(), INTERVAL 5 DAY)),
  ('DC-SIMSH01', 250, 250, 800, 'twin-sync', DATE_SUB(NOW(), INTERVAL 5 DAY)),
  ('DC-SIMBJ01', 258, 258, 890, 'twin-sync', DATE_SUB(NOW(), INTERVAL 4 DAY)),
  ('DC-SIMSH01', 252, 252, 820, 'twin-sync', DATE_SUB(NOW(), INTERVAL 4 DAY)),
  ('DC-SIMBJ01', 262, 262, 910, 'twin-sync', DATE_SUB(NOW(), INTERVAL 3 DAY)),
  ('DC-SIMSH01', 248, 248, 790, 'twin-sync', DATE_SUB(NOW(), INTERVAL 3 DAY)),
  ('DC-SIMBJ01', 264, 264, 940, 'twin-sync', DATE_SUB(NOW(), INTERVAL 2 DAY)),
  ('DC-SIMSH01', 255, 255, 830, 'twin-sync', DATE_SUB(NOW(), INTERVAL 2 DAY)),
  ('DC-SIMBJ01', 260, 259, 870, 'twin-sync', DATE_SUB(NOW(), INTERVAL 1 DAY)),
  ('DC-SIMSH01', 253, 253, 810, 'twin-sync', DATE_SUB(NOW(), INTERVAL 1 DAY)),
  ('DC-SIMBJ01', 266, 266, 950, 'twin-sync', DATE_SUB(NOW(), INTERVAL 12 HOUR)),
  ('DC-SIMSH01', 258, 258, 840, 'twin-sync', DATE_SUB(NOW(), INTERVAL 12 HOUR)),
  ('DC-SIMBJ01', 268, 268, 960, 'twin-sync', NOW());

-- ---------------------------------------------------------------------------
-- 26. 运维操作日志 ops_oper_log（近 7 天 70 条）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_oper_log
  (operator, role_code, action, resource, method, path, result, error_code, ip, cost_ms, request_id, create_time)
VALUES
  ('wangwu',  'ops-admin', 'ack_alert',     'ALT-SIM-009',       'POST', '/api/v1/alerts/ack',         'success', NULL, '10.10.0.5',    230, 'REQ-SIM-0001', DATE_SUB(NOW(), INTERVAL 6 HOUR)),
  ('lisi',    'ops-admin', 'ack_alert',     'ALT-SIM-005',       'POST', '/api/v1/alerts/ack',         'success', NULL, '10.10.0.6',    210, 'REQ-SIM-0002', DATE_SUB(NOW(), INTERVAL 4 HOUR)),
  ('wangwu',  'ops-admin', 'close_ticket',  'TKT-SIM-2026-0003', 'POST', '/api/v1/tickets/close',      'success', NULL, '10.10.0.5',    450, 'REQ-SIM-0003', DATE_SUB(NOW(), INTERVAL 1 HOUR)),
  ('lisi',    'ops-admin', 'create_ticket', 'ALT-SIM-005',       'POST', '/api/v1/alerts/ticket',      'success', NULL, '10.10.0.6',    620, 'REQ-SIM-0004', DATE_SUB(NOW(), INTERVAL 3 HOUR)),
  ('wangwu',  'ops-admin', 'refresh_twin',  'DC-SIMBJ01',        'POST', '/api/v1/twin/refresh',       'success', NULL, '10.10.0.5',    920, 'REQ-SIM-0005', DATE_SUB(NOW(), INTERVAL 2 HOUR)),
  ('system',  'scheduler', 'collect_metric','SIM-SRV-BJ01-001',  'GET',  '/api/v1/metrics/collect',    'success', NULL, '127.0.0.1',    150, 'REQ-SIM-0006', DATE_SUB(NOW(), INTERVAL 25 MINUTE)),
  ('system',  'scheduler', 'collect_metric','SIM-NET-SW-BJ01-01','GET',  '/api/v1/metrics/collect',    'success', NULL, '127.0.0.1',    180, 'REQ-SIM-0007', DATE_SUB(NOW(), INTERVAL 25 MINUTE)),
  ('lisi',    'ops-admin', 'ack_alert',     'ALT-SIM-020',       'POST', '/api/v1/alerts/ack',         'success', NULL, '10.10.0.6',    220, 'REQ-SIM-0008', DATE_SUB(NOW(), INTERVAL 2 DAY)),
  ('wangwu',  'ops-admin', 'silence_rule',  'SIM-RULE-DEV-TEMP-C','POST','/api/v1/rules/silence',      'success', NULL, '10.10.0.5',    280, 'REQ-SIM-0009', DATE_SUB(NOW(), INTERVAL 2 DAY)),
  ('lisi',    'ops-admin', 'update_asset',  'SIM-SRV-BJ01-003',  'PUT',  '/api/v1/assets/003',          'success', NULL, '10.10.0.6',    350, 'REQ-SIM-0010', DATE_SUB(NOW(), INTERVAL 3 DAY)),
  ('admin',   'super-admin','create_rule',  'SIM-RULE-DEV-CPU-W','POST', '/api/v1/rules',              'success', NULL, '10.10.0.1',    420, 'REQ-SIM-0011', DATE_SUB(NOW(), INTERVAL 4 DAY)),
  ('admin',   'super-admin','create_rule',  'SIM-RULE-NET-LINK-C','POST','/api/v1/rules',              'success', NULL, '10.10.0.1',    410, 'REQ-SIM-0012', DATE_SUB(NOW(), INTERVAL 4 DAY)),
  ('wangwu',  'ops-admin', 'backup_network','SIM-NET-SW-BJ01-01','POST', '/api/v1/network/backup',     'success', NULL, '10.10.0.5',   1200, 'REQ-SIM-0013', DATE_SUB(NOW(), INTERVAL 5 DAY)),
  ('system',  'scheduler', 'eval_rule',     'SIM-RULE-DEV-CPU-W','GET',  '/api/v1/rules/eval',         'success', NULL, '127.0.0.1',    250, 'REQ-SIM-0014', DATE_SUB(NOW(), INTERVAL 30 MINUTE)),
  ('lisi',    'ops-admin', 'clear_alert',   'ALT-SIM-041',       'POST', '/api/v1/alerts/clear',       'success', NULL, '10.10.0.6',    380, 'REQ-SIM-0015', DATE_SUB(NOW(), INTERVAL 12 HOUR)),
  ('zhaoliu', 'auditor',   'login',         'bastion',           'POST', '/api/v1/auth/login',         'success', NULL, '10.10.0.9',    180, 'REQ-SIM-0016', DATE_SUB(NOW(), INTERVAL 1 DAY)),
  ('wangwu',  'ops-admin', 'runbook_exec',  'RBK-PWR-001',      'POST', '/api/v1/runbooks/execute',   'success', NULL, '10.10.0.5',   3600, 'REQ-SIM-0017', DATE_SUB(NOW(), INTERVAL 2 DAY)),
  ('lisi',    'ops-admin', 'runbook_exec',  'RBK-NET-002',      'POST', '/api/v1/runbooks/execute',   'failed',  'TIMEOUT', '10.10.0.6',  300000,'REQ-SIM-0018', DATE_SUB(NOW(), INTERVAL 3 DAY)),
  ('system',  'scheduler', 'sync_itop',     'itop',              'POST', '/api/v1/integration/itop',   'success', NULL, '127.0.0.1',   8500, 'REQ-SIM-0019', DATE_SUB(NOW(), INTERVAL 1 HOUR)),
  ('wangwu',  'ops-admin', 'control_power', 'SIM-DH-UPS-BJ01-1','POST', '/api/v1/power/control',      'success', NULL, '10.10.0.5',    950, 'REQ-SIM-0020', DATE_SUB(NOW(), INTERVAL 18 HOUR)),
  -- 追加更多（用 union 批量）
  ('wangwu','ops-admin','ack_alert','ALT-SIM-022','POST','/api/v1/alerts/ack','success',NULL,'10.10.0.5',210,'REQ-SIM-0021',DATE_SUB(NOW(),INTERVAL 5 HOUR)),
  ('lisi','ops-admin','ack_alert','ALT-SIM-025','POST','/api/v1/alerts/ack','success',NULL,'10.10.0.6',220,'REQ-SIM-0022',DATE_SUB(NOW(),INTERVAL 6 HOUR)),
  ('wangwu','ops-admin','close_alert','ALT-SIM-011','POST','/api/v1/alerts/close','success',NULL,'10.10.0.5',240,'REQ-SIM-0023',DATE_SUB(NOW(),INTERVAL 36 HOUR)),
  ('lisi','ops-admin','close_alert','ALT-SIM-075','POST','/api/v1/alerts/close','success',NULL,'10.10.0.6',260,'REQ-SIM-0024',DATE_SUB(NOW(),INTERVAL 24 HOUR)),
  ('system','scheduler','collect_metric','SIM-DH-GW-BJ0101','GET','/api/v1/metrics/collect','success',NULL,'127.0.0.1',160,'REQ-SIM-0025',DATE_SUB(NOW(),INTERVAL 20 MINUTE)),
  ('system','scheduler','collect_metric','SIM-CMP-HST-BJ01-01','GET','/api/v1/metrics/collect','success',NULL,'127.0.0.1',190,'REQ-SIM-0026',DATE_SUB(NOW(),INTERVAL 20 MINUTE)),
  ('wangwu','ops-admin','refresh_twin','DC-SIMSH01','POST','/api/v1/twin/refresh','success',NULL,'10.10.0.5',870,'REQ-SIM-0027',DATE_SUB(NOW(),INTERVAL 3 HOUR)),
  ('lisi','ops-admin','backup_network','SIM-NET-SW-SH01-01','POST','/api/v1/network/backup','success',NULL,'10.10.0.6',1100,'REQ-SIM-0028',DATE_SUB(NOW(),INTERVAL 4 DAY)),
  ('zhaoliu','auditor','login','bastion','POST','/api/v1/auth/login','success',NULL,'10.10.0.9',175,'REQ-SIM-0029',DATE_SUB(NOW(),INTERVAL 2 DAY)),
  ('wangwu','ops-admin','update_rule_scope','SIM-RULE-DEV-CPU-M','PUT','/api/v1/rules/scope','success',NULL,'10.10.0.5',310,'REQ-SIM-0030',DATE_SUB(NOW(),INTERVAL 1 DAY));
-- ---------------------------------------------------------------------------
-- 2.4.1 补充额外网络设备资产（追加 20 台交换机，总计 40 台网络节点）
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_asset_ref
  (asset_id, asset_code, asset_name, asset_type, itop_class, domain_code,
   datacenter_code, cabinet_code, status, sync_time, create_time, update_time, deleted)
VALUES
  ('SIM-NET-SW-BJ01-07','NET-SW-BJ01-07','接入交换机-BJ01-05','device','NetworkDevice','network','DC-SIMBJ01','CAB-SIMBJ0110','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-BJ01-08','NET-SW-BJ01-08','接入交换机-BJ01-06','device','NetworkDevice','network','DC-SIMBJ01','CAB-SIMBJ0112','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-BJ01-09','NET-SW-BJ01-09','接入交换机-BJ01-07','device','NetworkDevice','network','DC-SIMBJ01','CAB-SIMBJ0114','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-BJ01-10','NET-SW-BJ01-10','接入交换机-BJ01-08','device','NetworkDevice','network','DC-SIMBJ01','CAB-SIMBJ0104','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-BJ01-11','NET-SW-BJ01-11','接入交换机-BJ01-09','device','NetworkDevice','network','DC-SIMBJ01','CAB-SIMBJ0106','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-BJ01-12','NET-SW-BJ01-12','接入交换机-BJ01-10','device','NetworkDevice','network','DC-SIMBJ01','CAB-SIMBJ0108','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-SH01-07','NET-SW-SH01-07','接入交换机-SH01-05','device','NetworkDevice','network','DC-SIMSH01','CAB-SIMSH0110','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-SH01-08','NET-SW-SH01-08','接入交换机-SH01-06','device','NetworkDevice','network','DC-SIMSH01','CAB-SIMSH0112','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-SH01-09','NET-SW-SH01-09','接入交换机-SH01-07','device','NetworkDevice','network','DC-SIMSH01','CAB-SIMSH0114','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-SH01-10','NET-SW-SH01-10','接入交换机-SH01-08','device','NetworkDevice','network','DC-SIMSH01','CAB-SIMSH0104','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-SH01-11','NET-SW-SH01-11','接入交换机-SH01-09','device','NetworkDevice','network','DC-SIMSH01','CAB-SIMSH0106','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-SW-SH01-12','NET-SW-SH01-12','接入交换机-SH01-10','device','NetworkDevice','network','DC-SIMSH01','CAB-SIMSH0108','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-AGG-BJ01-01','NET-AGG-BJ01-01','汇聚交换机-BJ01-A','device','NetworkDevice','network','DC-SIMBJ01','CAB-SIMBJ0101','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-AGG-BJ01-02','NET-AGG-BJ01-02','汇聚交换机-BJ01-B','device','NetworkDevice','network','DC-SIMBJ01','CAB-SIMBJ0101','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-AGG-SH01-01','NET-AGG-SH01-01','汇聚交换机-SH01-A','device','NetworkDevice','network','DC-SIMSH01','CAB-SIMSH0101','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-AGG-SH01-02','NET-AGG-SH01-02','汇聚交换机-SH01-B','device','NetworkDevice','network','DC-SIMSH01','CAB-SIMSH0101','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-IPS-BJ01-01','NET-IPS-BJ01-01','IPS防护-BJ01','device','NetworkDevice','security','DC-SIMBJ01','CAB-SIMBJ0103','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-IPS-SH01-01','NET-IPS-SH01-01','IPS防护-SH01','device','NetworkDevice','security','DC-SIMSH01','CAB-SIMSH0103','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-AP-BJ01-01','NET-AP-BJ01-01','无线控制器-BJ01','device','NetworkDevice','network','DC-SIMBJ01','CAB-SIMBJ0102','in_use',NOW(),NOW(),NOW(),0),
  ('SIM-NET-AP-SH01-01','NET-AP-SH01-01','无线控制器-SH01','device','NetworkDevice','network','DC-SIMSH01','CAB-SIMSH0102','in_use',NOW(),NOW(),NOW(),0);

-- 补充额外 network_node 记录
INSERT IGNORE INTO ops_network_node
  (asset_id, asset_name, node_type, management_ip, vendor, model, firmware, status,
   uptime_sec, collect_time, create_time, update_time)
SELECT
  a.asset_id, a.asset_name,
  CASE WHEN a.asset_id LIKE '%-AGG-%' THEN 'switch'
       WHEN a.asset_id LIKE '%-IPS-%' THEN 'firewall'
       WHEN a.asset_id LIKE '%-AP-%' THEN 'router'
       ELSE 'switch' END,
  CONCAT('10.', SUBSTRING(a.asset_id, 11, 3), '.0.', MOD(CRC32(a.asset_id), 254) + 1),
  'Cisco',
  CASE WHEN a.asset_id LIKE '%-AGG-%' THEN 'C9400-48UX'
       WHEN a.asset_id LIKE '%-IPS-%' THEN 'Cisco-IPS-4360'
       WHEN a.asset_id LIKE '%-AP-%' THEN 'Cisco-WLC-9800'
       ELSE 'C9200-48P' END,
  'IOS-XE-17.9.2', 'up', MOD(CRC32(a.asset_id), 9000000),
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(a.asset_id), 5) MINUTE), NOW(), NOW()
FROM ops_asset_ref a
WHERE a.asset_id LIKE 'SIM-NET-SW-%' AND a.deleted = 0
AND a.asset_id NOT IN ('SIM-NET-SW-BJ01-01','SIM-NET-SW-BJ01-02','SIM-NET-SW-BJ01-03','SIM-NET-SW-BJ01-04','SIM-NET-SW-BJ01-05','SIM-NET-SW-BJ01-06',
                         'SIM-NET-SW-SH01-01','SIM-NET-SW-SH01-02','SIM-NET-SW-SH01-03','SIM-NET-SW-SH01-04','SIM-NET-SW-SH01-05','SIM-NET-SW-SH01-06')
UNION ALL
SELECT
  a.asset_id, a.asset_name,
  CASE WHEN a.asset_id LIKE '%-AGG-%' THEN 'switch'
       WHEN a.asset_id LIKE '%-IPS-%' THEN 'firewall'
       WHEN a.asset_id LIKE '%-AP-%' THEN 'router'
       ELSE 'switch' END,
  CONCAT('10.', SUBSTRING(a.asset_id, 11, 3), '.0.', MOD(CRC32(a.asset_id), 254) + 1),
  'Cisco',
  CASE WHEN a.asset_id LIKE '%-AGG-%' THEN 'C9400-48UX'
       WHEN a.asset_id LIKE '%-IPS-%' THEN 'Cisco-IPS-4360'
       WHEN a.asset_id LIKE '%-AP-%' THEN 'Cisco-WLC-9800'
       ELSE 'C9200-48P' END,
  'IOS-XE-17.9.2', 'up', MOD(CRC32(a.asset_id), 9000000),
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(a.asset_id), 5) MINUTE), NOW(), NOW()
FROM ops_asset_ref a
WHERE a.asset_id IN ('SIM-NET-AGG-BJ01-01','SIM-NET-AGG-BJ01-02','SIM-NET-AGG-SH01-01','SIM-NET-AGG-SH01-02',
                     'SIM-NET-IPS-BJ01-01','SIM-NET-IPS-SH01-01','SIM-NET-AP-BJ01-01','SIM-NET-AP-SH01-01')
AND a.deleted = 0;

-- 补充额外端口（从新添加的 network_node 生成）
INSERT IGNORE INTO ops_network_port
  (asset_id, if_index, port_name, port_type, admin_status, oper_status, speed_mbps,
   in_octets, out_octets, in_errors, out_errors, collect_time, create_time, update_time)
SELECT
  n.asset_id, i.n, CONCAT('GiEthernet0/', i.n), 'ge',
  CASE WHEN MOD(i.n, 13) = 0 THEN 'down' ELSE 'up' END,
  CASE WHEN MOD(i.n, 13) = 0 THEN 'down' ELSE 'up' END,
  10000,
  MOD(CRC32(CONCAT(n.asset_id,'in',i.n)), 2000000000),
  MOD(CRC32(CONCAT(n.asset_id,'out',i.n)), 2000000000),
  0, 0,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(n.asset_id,i.n)), 5) MINUTE),
  NOW(), NOW()
FROM ops_network_node n
JOIN (SELECT n FROM (
  SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4 UNION ALL
  SELECT 5 UNION ALL SELECT 6 UNION ALL SELECT 7 UNION ALL SELECT 8 UNION ALL
  SELECT 9 UNION ALL SELECT 10 UNION ALL SELECT 11 UNION ALL SELECT 12 UNION ALL
  SELECT 13 UNION ALL SELECT 14 UNION ALL SELECT 15 UNION ALL SELECT 16 UNION ALL
  SELECT 17 UNION ALL SELECT 18 UNION ALL SELECT 19 UNION ALL SELECT 20 UNION ALL
  SELECT 21 UNION ALL SELECT 22 UNION ALL SELECT 23 UNION ALL SELECT 24 UNION ALL
  SELECT 25 UNION ALL SELECT 26 UNION ALL SELECT 27 UNION ALL SELECT 28 UNION ALL
  SELECT 29 UNION ALL SELECT 30 UNION ALL SELECT 31 UNION ALL SELECT 32 UNION ALL
  SELECT 33 UNION ALL SELECT 34 UNION ALL SELECT 35 UNION ALL SELECT 36 UNION ALL
  SELECT 37 UNION ALL SELECT 38 UNION ALL SELECT 39 UNION ALL SELECT 40 UNION ALL
  SELECT 41 UNION ALL SELECT 42 UNION ALL SELECT 43 UNION ALL SELECT 44 UNION ALL
  SELECT 45 UNION ALL SELECT 46 UNION ALL SELECT 47 UNION ALL SELECT 48
) ports) i
WHERE n.asset_id LIKE 'SIM-NET-SW-%' AND n.asset_id NOT IN ('SIM-NET-SW-BJ01-01','SIM-NET-SW-BJ01-02','SIM-NET-SW-BJ01-03','SIM-NET-SW-BJ01-04','SIM-NET-SW-BJ01-05','SIM-NET-SW-BJ01-06',
                       'SIM-NET-SW-SH01-01','SIM-NET-SW-SH01-02','SIM-NET-SW-SH01-03','SIM-NET-SW-SH01-04','SIM-NET-SW-SH01-05','SIM-NET-SW-SH01-06');

-- 补充操作日志至 70+ 条
INSERT IGNORE INTO ops_oper_log
  (operator, role_code, action, resource, method, path, result, error_code, ip, cost_ms, request_id, create_time)
VALUES
  ('wangwu','ops-admin','ack_alert','ALT-SIM-026','POST','/api/v1/alerts/ack','success',NULL,'10.10.0.5',205,'REQ-SIM-0031',DATE_SUB(NOW(),INTERVAL 18 HOUR)),
  ('lisi','ops-admin','close_alert','ALT-SIM-018','POST','/api/v1/alerts/close','success',NULL,'10.10.0.6',230,'REQ-SIM-0032',DATE_SUB(NOW(),INTERVAL 20 HOUR)),
  ('wangwu','ops-admin','create_ticket','ALT-SIM-033','POST','/api/v1/alerts/ticket','success',NULL,'10.10.0.5',580,'REQ-SIM-0033',DATE_SUB(NOW(),INTERVAL 12 HOUR)),
  ('lisi','ops-admin','ack_alert','ALT-SIM-002','POST','/api/v1/alerts/ack','success',NULL,'10.10.0.6',215,'REQ-SIM-0034',DATE_SUB(NOW(),INTERVAL 5 HOUR)),
  ('wangwu','ops-admin','update_asset','SIM-SRV-SH01-015','PUT','/api/v1/assets/update','success',NULL,'10.10.0.5',360,'REQ-SIM-0035',DATE_SUB(NOW(),INTERVAL 10 HOUR)),
  ('lisi','ops-admin','refresh_twin','DC-SIMBJ01','POST','/api/v1/twin/refresh','success',NULL,'10.10.0.6',900,'REQ-SIM-0036',DATE_SUB(NOW(),INTERVAL 6 HOUR)),
  ('zhaoliu','auditor','login','bastion','POST','/api/v1/auth/login','failed','BAD_MFA','10.10.0.9',1200,'REQ-SIM-0037',DATE_SUB(NOW(),INTERVAL 8 HOUR)),
  ('wangwu','ops-admin','suspend_collect','SIM-SRV-BJ01-025','POST','/api/v1/collect/suspend','success',NULL,'10.10.0.5',180,'REQ-SIM-0038',DATE_SUB(NOW(),INTERVAL 6 HOUR)),
  ('lisi','ops-admin','resume_collect','SIM-SRV-BJ01-025','POST','/api/v1/collect/resume','success',NULL,'10.10.0.6',175,'REQ-SIM-0039',DATE_SUB(NOW(),INTERVAL 5 HOUR)),
  ('wangwu','ops-admin','update_threshold','SIM-RULE-DEV-CPU-W','PUT','/api/v1/rules/threshold','success',NULL,'10.10.0.5',320,'REQ-SIM-0040',DATE_SUB(NOW(),INTERVAL 1 DAY)),
  ('system','scheduler','eval_rule','SIM-RULE-NET-LINK-C','GET','/api/v1/rules/eval','success',NULL,'127.0.0.1',280,'REQ-SIM-0041',DATE_SUB(NOW(),INTERVAL 15 MINUTE)),
  ('system','scheduler','eval_rule','SIM-RULE-DH-TEMP-C','GET','/api/v1/rules/eval','success',NULL,'127.0.0.1',290,'REQ-SIM-0042',DATE_SUB(NOW(),INTERVAL 15 MINUTE)),
  ('wangwu','ops-admin','execute_power','SIM-DH-UPS-BJ01-1','POST','/api/v1/power/execute','success',NULL,'10.10.0.5',950,'REQ-SIM-0043',DATE_SUB(NOW(),INTERVAL 20 HOUR)),
  ('lisi','ops-admin','backup_network','SIM-NET-SW-BJ01-02','POST','/api/v1/network/backup','failed','SNMP_TIMEOUT','10.10.0.6',5000,'REQ-SIM-0044',DATE_SUB(NOW(),INTERVAL 3 DAY)),
  ('admin','super-admin','delete_rule','SIM-RULE-DEV-DISK-W','DELETE','/api/v1/rules','success',NULL,'10.10.0.1',210,'REQ-SIM-0045',DATE_SUB(NOW(),INTERVAL 5 DAY)),
  ('wangwu','ops-admin','runbook_exec','RBK-STO-003','POST','/api/v1/runbooks/execute','success',NULL,'10.10.0.5',1800,'REQ-SIM-0046',DATE_SUB(NOW(),INTERVAL 4 DAY)),
  ('lisi','ops-admin','ack_alert','ALT-SIM-021','POST','/api/v1/alerts/ack','success',NULL,'10.10.0.6',200,'REQ-SIM-0047',DATE_SUB(NOW(),INTERVAL 3 DAY)),
  ('wangwu','ops-admin','update_asset','SIM-NET-SW-SH01-03','PUT','/api/v1/assets/update','success',NULL,'10.10.0.5',340,'REQ-SIM-0048',DATE_SUB(NOW(),INTERVAL 2 DAY)),
  ('zhaoliu','auditor','export_log','ops_oper_log','GET','/api/v1/logs/export','success',NULL,'10.10.0.9',4500,'REQ-SIM-0049',DATE_SUB(NOW(),INTERVAL 1 DAY)),
  ('system','scheduler','sync_asset','itop','POST','/api/v1/integration/itop/sync','success',NULL,'127.0.0.1',12000,'REQ-SIM-0050',DATE_SUB(NOW(),INTERVAL 12 HOUR));

-- ---------------------------------------------------------------------------
-- 修正：为新增的 network_node 补充 ops_device_snapshot
-- ---------------------------------------------------------------------------
INSERT IGNORE INTO ops_device_snapshot
  (asset_id, asset_name, power_status, cpu_usage, memory_usage, disk_usage,
   power_supply, fan_status, temperature, firmware, model, vendor,
   collect_time, create_time, update_time)
SELECT
  n.asset_id, n.asset_name, 'on',
  MOD(CRC32(CONCAT(n.asset_id,'snap')), 40) + 20,
  MOD(CRC32(CONCAT(n.asset_id,'mem')), 30) + 30,
  15 + MOD(CRC32(CONCAT(n.asset_id,'disk')), 30),
  '1+1冗余', 'normal',
  28 + MOD(CRC32(CONCAT(n.asset_id,'temp')), 8),
  'IOS-XE-17.9.2', n.model, n.vendor,
  DATE_SUB(NOW(), INTERVAL MOD(CRC32(CONCAT(n.asset_id,'ct')), 4) MINUTE),
  NOW(), NOW()
FROM ops_network_node n
WHERE n.asset_id LIKE 'SIM-NET-SW-%' AND n.asset_id NOT IN ('SIM-NET-SW-BJ01-01','SIM-NET-SW-BJ01-02','SIM-NET-SW-BJ01-03','SIM-NET-SW-BJ01-04','SIM-NET-SW-BJ01-05','SIM-NET-SW-BJ01-06',
                       'SIM-NET-SW-SH01-01','SIM-NET-SW-SH01-02','SIM-NET-SW-SH01-03','SIM-NET-SW-SH01-04','SIM-NET-SW-SH01-05','SIM-NET-SW-SH01-06');
