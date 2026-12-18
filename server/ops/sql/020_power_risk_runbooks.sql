-- ---------------------------------------------------------------------------
-- P2-4：S-05 容量预测 / S-06 部件（电池）故障预测 Runbook
--
-- 说明：
--   - 两个场景只开放 suggest / confirm，不进入 auto，容量与电池风险均由人工确认；
--   - 步骤复用已注册动作 check_preconditions / collect_diagnostics / escalate_and_isolate，
--     不引入新的执行动作，避免影响既有决策执行器。
-- ---------------------------------------------------------------------------
INSERT INTO ops_runbook
  (runbook_code, runbook_name, version, scene_code, risk_level, modes, preconditions,
   steps, status, description, create_time, update_time, create_by, update_by, deleted)
VALUES
  ('RB-S05-POWER-CAPACITY', '电源容量预警处置', 1, 'S-05', 'medium',
   JSON_ARRAY('suggest', 'confirm'),
   JSON_ARRAY('asset.managed == true', 'change_window.active == false'),
   JSON_ARRAY(
     JSON_OBJECT('id', 'precheck', 'name', '影响面与容量校验', 'action', 'check_preconditions', 'timeout', 30, 'on_fail', 'abort'),
     JSON_OBJECT('id', 'snapshot', 'name', '采集容量与电池快照', 'action', 'collect_diagnostics', 'timeout', 60, 'on_fail', 'continue'),
     JSON_OBJECT('id', 'escalate', 'name', '推送扩容建议并转单', 'action', 'escalate_and_isolate',
                 'params', JSON_OBJECT('notify', JSON_ARRAY('owner', 'oncall'), 'isolate', false, 'ticket', true),
                 'timeout', 60, 'on_fail', 'takeover')
   ),
   'enabled', 'S-05 电源容量预测处置（仅建议/确认）', NOW(), NOW(), 'system', 'system', 0),
  ('RB-S06-BATTERY-REPLACE', '电池更换建议', 1, 'S-06', 'medium',
   JSON_ARRAY('suggest', 'confirm'),
   JSON_ARRAY('asset.managed == true', 'change_window.active == false'),
   JSON_ARRAY(
     JSON_OBJECT('id', 'precheck', 'name', '电池风险与准入校验', 'action', 'check_preconditions', 'timeout', 30, 'on_fail', 'abort'),
     JSON_OBJECT('id', 'snapshot', 'name', '采集电池 SOH 快照', 'action', 'collect_diagnostics', 'timeout', 60, 'on_fail', 'continue'),
     JSON_OBJECT('id', 'escalate', 'name', '生成更换工单并通知责任人', 'action', 'escalate_and_isolate',
                 'params', JSON_OBJECT('notify', JSON_ARRAY('owner'), 'isolate', false, 'ticket', true),
                 'timeout', 60, 'on_fail', 'takeover')
   ),
   'enabled', 'S-06 电池寿命预测处置（仅建议/确认）', NOW(), NOW(), 'system', 'system', 0)
ON DUPLICATE KEY UPDATE
  runbook_name = VALUES(runbook_name), scene_code = VALUES(scene_code),
  risk_level = VALUES(risk_level), modes = VALUES(modes), preconditions = VALUES(preconditions),
  steps = VALUES(steps), status = VALUES(status), description = VALUES(description),
  update_time = VALUES(update_time), update_by = VALUES(update_by), deleted = 0;

INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 1, 'precheck', '影响面与容量校验', 'check_preconditions', NULL, 30, 'abort', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S05-POWER-CAPACITY' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 2, 'snapshot', '采集容量与电池快照', 'collect_diagnostics', NULL, 60, 'continue', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S05-POWER-CAPACITY' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 3, 'escalate', '推送扩容建议并转单', 'escalate_and_isolate',
       JSON_OBJECT('notify', JSON_ARRAY('owner', 'oncall'), 'isolate', false, 'ticket', true), 60, 'takeover', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S05-POWER-CAPACITY' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);

INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 1, 'precheck', '电池风险与准入校验', 'check_preconditions', NULL, 30, 'abort', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S06-BATTERY-REPLACE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 2, 'snapshot', '采集电池 SOH 快照', 'collect_diagnostics', NULL, 60, 'continue', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S06-BATTERY-REPLACE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
INSERT INTO ops_runbook_step
  (runbook_id, step_order, step_id, step_name, action, params_json, timeout_sec, on_fail, idempotency, create_time)
SELECT r.id, 3, 'escalate', '生成更换工单并通知责任人', 'escalate_and_isolate',
       JSON_OBJECT('notify', JSON_ARRAY('owner'), 'isolate', false, 'ticket', true), 60, 'takeover', NULL, NOW()
  FROM ops_runbook r WHERE r.runbook_code = 'RB-S06-BATTERY-REPLACE' AND r.version = 1 AND r.deleted = 0
ON DUPLICATE KEY UPDATE step_order = VALUES(step_order), step_name = VALUES(step_name),
  action = VALUES(action), params_json = VALUES(params_json), timeout_sec = VALUES(timeout_sec),
  on_fail = VALUES(on_fail), idempotency = VALUES(idempotency);
