-- ============================================================================
-- T2 许可证策略初始种子（SPDX 标识 × allow/review/deny + 传染型标注）
--
-- policy 含义：
--   allow  — 允许使用；
--   review — 需要人工评审，不得自动阻断但必须留痕；
--   deny   — 硬阻断，LIC-001 规则将直接返回 blocked。
--
-- transmission_type（传染能力）：
--   strong — GPL/LGPL，强传染，组合使用需特别注意；
--   weak   — MPL/LGPL-v3，弱传染；
--   none   — MIT/Apache/BSD，无传染。
--
-- risk_level：1 高 / 2 中 / 3 低，用于总览与例外评估；
-- INSERT IGNORE 依赖 PRIMARY KEY(license_code)，可重复执行。
-- ============================================================================

INSERT IGNORE INTO tech_license_rule
  (license_code, transmission_type, policy, risk_level, note, update_time)
VALUES
  ('MIT',            'none',  'allow', 3, '最宽松允许使用', NOW()),
  ('Apache-2.0',     'none',  'allow', 3, '允许使用，注意专利条款', NOW()),
  ('BSD-2-Clause',   'none',  'allow', 3, '允许使用', NOW()),
  ('BSD-3-Clause',   'none',  'allow', 3, '允许使用', NOW()),
  ('MPL-2.0',        'weak',  'review', 2, '文件级弱传染，组合使用评审', NOW()),
  ('LGPL-2.1-only',  'strong','review', 2, '库级强传染，动态链接也注意', NOW()),
  ('LGPL-3.0-only',  'strong','review', 2, 'LGPL v3 弱传染但需评估', NOW()),
  ('GPL-2.0-only',   'strong','deny',   1, '强传染，禁止静态/动态链接', NOW()),
  ('GPL-3.0-only',   'strong','deny',   1, '强传染，禁止静态/动态链接', NOW()),
  ('AGPL-3.0-only',  'strong','deny',   1, '网络服务强传染，禁止', NOW()),
  ('SSPL',           'strong','deny',   1, '商业限制，禁止作为生产组件', NOW()),
  ('UNLICENSED',     'none',  'deny',   1, '无许可证组件，禁止直接引入', NOW());
