-- ============================================================================
-- T2 准入门禁初始规则（9 条，按方案 §10.3 落地）
--
-- 规则维度：SEC（安全）/ LIC（许可证）/ XC（信创）/ OPS（运维）/ CMP（合规）
-- 评估只消费本规则表，阈值、比较符、必需均在表内，不写死代码；
-- 人工评分 weight 总和 = 100，对应 6 维评分卡；
-- INSERT IGNORE 依赖 uk_rule_code(rule_code)，可重复执行。
--
-- 规则码  维度    字段                  比较符   阈值           必需  权重  含义（正向语义：条件为真=合规）
-- -----------------------------------------------------------------------------
-- SEC-001  security cve_critical_open   lte     0              是     0     Critical CVE=0 才合规
-- SEC-002  security cve_high_open       lte     2              是     0     High CVE≤2 才合规
-- LIC-001  license  license_policy      ne      deny           是     0     不得为 deny
-- LIC-002  license  license_policy      ne      review         否     0     review 需人工评审
-- XC-001   xinchuang xinchuang_flag     eq      1              否     15    信创资产必须有适配
-- OPS-001  ops      sbom_present        eq      1              是     20    必须有 SBOM 摘要
-- OPS-002  ops      signature_status    eq      verified       否     15    制品签名已验证
-- CMP-001  compliance eol_days           gte     90             是     0     EOL 必须 ≥ 90 天
-- PERF-001 performance eol_days         gte     365            否     10    EOL 必须 ≥ 365 天
-- ============================================================================

INSERT IGNORE INTO tech_gate_rule
  (rule_code, rule_name, dimension, `field`, operator, threshold, required, weight, enabled, description,
   create_by, create_time, update_by, update_time)
VALUES
  ('SEC-001', 'Critical 未闭环', 'security',  'cve_critical_open', 'lte',     '0',    1,  0, 1, 'Critical CVE=0 才合规',        'seed', NOW(), 'seed', NOW()),
  ('SEC-002', 'High 未闭环上限',  'security',  'cve_high_open',     'lte',     '2',    1,  0, 1, 'High CVE≤2 才合规',             'seed', NOW(), 'seed', NOW()),
  ('LIC-001', 'deny 许可证硬阻断', 'license',   'license_policy',    'ne',      'deny', 1,  0, 1, '不得为 deny 许可证',           'seed', NOW(), 'seed', NOW()),
  ('LIC-002', 'review 许可证',    'license',   'license_policy',    'ne',      'review', 0, 0, 1, 'review 许可证需人工评审',      'seed', NOW(), 'seed', NOW()),
  ('XC-001',  '信创适配覆盖',      'xinchuang', 'xinchuang_flag',    'eq',      '1',    0, 15, 1, '信创资产需有适配证据',         'seed', NOW(), 'seed', NOW()),
  ('OPS-001', 'SBOM 摘要必需',    'ops',       'sbom_present',      'eq',      '1',    1, 20, 1, '必须有 SBOM 摘要',             'seed', NOW(), 'seed', NOW()),
  ('OPS-002', '制品签名已验证',   'ops',       'signature_status',  'eq',      'verified', 0, 15, 1, '制品签名验证通过',            'seed', NOW(), 'seed', NOW()),
  ('CMP-001', '90 天内 EOL 硬阻断','compliance', 'eol_days',         'gte',     '90',   1,  0, 1, 'EOL 必须 ≥ 90 天',              'seed', NOW(), 'seed', NOW()),
  ('PERF-001','365 天内 EOL 警告', 'performance','eol_days',          'gte',     '365',  0, 10, 1, 'EOL 必须 ≥ 365 天',             'seed', NOW(), 'seed', NOW());
