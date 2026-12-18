/**
 * 轻量质量规则引擎（S1 规则试算 / S5 批量质检共用）
 *
 * 支持类型：
 *   required     必填
 *   unique       唯一（单字段或字段组合）
 *   range        数值区间
 *   regex        正则
 *   enum         值域（取值必须属于允许集合）
 *   cross_source 跨源一致性（本地值必须存在于外部源值集合）
 *   timeliness   时效性（时间字段距今不得超过阈值）
 *   accessibility 可访问性（关键字段可读且非占位值）
 *
 * 入参 records 为对象数组，字段名兼容 camelCase / snake_case。
 */

const RULE_TYPES = [
  'required',
  'unique',
  'range',
  'regex',
  'enum',
  'cross_source',
  'timeliness',
  'accessibility',
];

/** 可访问性规则默认视为「不可读/占位」的取值 */
const ACCESSIBILITY_PLACEHOLDERS = [
  '-',
  '--',
  'n/a',
  'na',
  'null',
  'none',
  'unknown',
  '***',
  '******',
  '待补充',
  '未知',
];

function normalizeFieldName(field) {
  return String(field || '').trim();
}

function readField(row, field) {
  if (!row || !field) return undefined;
  if (Object.prototype.hasOwnProperty.call(row, field)) return row[field];
  const camel = field.replace(/_([a-z])/g, (_, char) => char.toUpperCase());
  if (Object.prototype.hasOwnProperty.call(row, camel)) return row[camel];
  const snake = field.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);
  if (Object.prototype.hasOwnProperty.call(row, snake)) return row[snake];
  return undefined;
}

function isEmpty(value) {
  return value === undefined || value === null || String(value).trim() === '';
}

function parseConfig(rule) {
  const raw = rule.ruleConfig ?? rule.rule_config ?? {};
  if (typeof raw === 'string') return JSON.parse(raw);
  return raw || {};
}

function issue(index, field, value, message) {
  return { index, field, value: value ?? null, message };
}

function evaluateRequired(config, records) {
  const fields = config.fields || (config.field ? [config.field] : []);
  const issues = [];
  records.forEach((row, index) => {
    for (const field of fields) {
      if (isEmpty(readField(row, field))) {
        issues.push(issue(index, field, null, `${field} 不能为空`));
      }
    }
  });
  return issues;
}

function evaluateUnique(config, records) {
  const fields = config.fields || (config.field ? [config.field] : []);
  const issues = [];
  if (fields.length === 0) return issues;
  const seen = new Map();
  records.forEach((row, index) => {
    const key = fields.map((field) => String(readField(row, field) ?? '')).join('\u0001');
    if (isEmpty(key.replace(/\u0001/g, ''))) return;
    if (seen.has(key)) {
      issues.push(
        issue(index, fields.join(','), key.replace(/\u0001/g, '|'), `与第 ${seen.get(key) + 1} 行重复`),
      );
    } else {
      seen.set(key, index);
    }
  });
  return issues;
}

function evaluateRange(config, records) {
  const field = normalizeFieldName(config.field);
  const issues = [];
  if (!field) return issues;
  records.forEach((row, index) => {
    const value = readField(row, field);
    if (isEmpty(value)) return;
    const number = Number(value);
    if (!Number.isFinite(number)) {
      issues.push(issue(index, field, value, '不是有效数字'));
      return;
    }
    if (config.min !== undefined && number < Number(config.min)) {
      issues.push(issue(index, field, value, `小于下限 ${config.min}`));
    }
    if (config.max !== undefined && number > Number(config.max)) {
      issues.push(issue(index, field, value, `大于上限 ${config.max}`));
    }
  });
  return issues;
}

function evaluateRegex(config, records) {
  const field = normalizeFieldName(config.field);
  const issues = [];
  if (!field || !config.pattern) return issues;
  let expression;
  try {
    expression = new RegExp(String(config.pattern));
  } catch (error) {
    throw new Error(`规则正则非法: ${error.message}`);
  }
  records.forEach((row, index) => {
    const value = readField(row, field);
    if (isEmpty(value)) return;
    if (!expression.test(String(value))) {
      issues.push(issue(index, field, value, '不符合编码规范'));
    }
  });
  return issues;
}

function evaluateEnum(config, records) {
  const field = normalizeFieldName(config.field);
  const values = Array.isArray(config.values) ? config.values.map((value) => String(value)) : [];
  const issues = [];
  if (!field || values.length === 0) return issues;
  const allowed = new Set(values);
  records.forEach((row, index) => {
    const value = readField(row, field);
    if (isEmpty(value)) return;
    if (!allowed.has(String(value))) {
      issues.push(issue(index, field, value, `取值不在允许范围: ${values.join('/')}`));
    }
  });
  return issues;
}

function parseTime(value) {
  if (value instanceof Date) return value.getTime();
  const text = String(value).trim();
  if (!text) return Number.NaN;
  const normalized = text.includes(' ') && !text.includes('T') ? text.replace(' ', 'T') : text;
  return Date.parse(normalized);
}

function evaluateTimeliness(config, records) {
  const field = normalizeFieldName(config.field || config.timeField || 'last_sync_time');
  const maxAgeMinutes = Number(config.maxAgeMinutes ?? config.max_age_minutes ?? 0);
  const issues = [];
  if (!field || !Number.isFinite(maxAgeMinutes) || maxAgeMinutes <= 0) return issues;
  const nowMs = Number.isFinite(Number(config.now)) ? Number(config.now) : Date.now();
  records.forEach((row, index) => {
    const value = readField(row, field);
    if (isEmpty(value)) {
      issues.push(issue(index, field, null, `${field} 为空，无法判定时效性`));
      return;
    }
    const time = parseTime(value);
    if (!Number.isFinite(time)) {
      issues.push(issue(index, field, value, `${field} 不是有效时间`));
      return;
    }
    const ageMinutes = (nowMs - time) / 60000;
    if (ageMinutes > maxAgeMinutes) {
      issues.push(
        issue(index, field, value, `数据已过期 ${Math.round(ageMinutes)} 分钟（阈值 ${maxAgeMinutes} 分钟）`),
      );
    }
  });
  return issues;
}

function evaluateAccessibility(config, records) {
  const fields = config.fields || (config.field ? [config.field] : []);
  const configured = Array.isArray(config.placeholders) ? config.placeholders : [];
  const placeholders = new Set(
    [...ACCESSIBILITY_PLACEHOLDERS, ...configured].map((value) => String(value).toLowerCase()),
  );
  const issues = [];
  if (fields.length === 0) return issues;
  records.forEach((row, index) => {
    for (const field of fields) {
      const value = readField(row, field);
      if (isEmpty(value)) {
        issues.push(issue(index, field, null, `${field} 不可读取（空值）`));
      } else if (placeholders.has(String(value).trim().toLowerCase())) {
        issues.push(issue(index, field, value, `${field} 为占位值，数据不可访问`));
      }
    }
  });
  return issues;
}

function evaluateCrossSource(config, records) {
  const field = normalizeFieldName(config.localField ?? config.local_field ?? config.field);
  const externalValues = config.externalValues;
  if (!field || !Array.isArray(externalValues)) {
    return { skipped: true, issues: [] };
  }
  const external = new Set(externalValues.map((value) => String(value)));
  const issues = [];
  records.forEach((row, index) => {
    const value = readField(row, field);
    if (isEmpty(value)) return;
    if (!external.has(String(value))) {
      issues.push(issue(index, field, value, '源系统中不存在该值'));
    }
  });
  return { skipped: false, issues };
}

/**
 * 执行单条规则
 * @returns {{ruleType:string,total:number,pass:number,fail:number,skipped:boolean,score:number,issues:object[]}}
 */
function evaluateRule(rule, records) {
  const ruleType = rule.ruleType ?? rule.rule_type;
  if (!RULE_TYPES.includes(ruleType)) {
    throw new Error(`不支持的规则类型: ${ruleType}`);
  }
  if (!Array.isArray(records)) {
    throw new Error('records 必须是数组');
  }
  const config = parseConfig(rule);

  let issues = [];
  let skipped = false;
  switch (ruleType) {
    case 'required':
      issues = evaluateRequired(config, records);
      break;
    case 'unique':
      issues = evaluateUnique(config, records);
      break;
    case 'range':
      issues = evaluateRange(config, records);
      break;
    case 'regex':
      issues = evaluateRegex(config, records);
      break;
    case 'enum':
      issues = evaluateEnum(config, records);
      break;
    case 'cross_source': {
      const result = evaluateCrossSource(config, records);
      issues = result.issues;
      skipped = result.skipped;
      break;
    }
    case 'timeliness':
      issues = evaluateTimeliness(config, records);
      break;
    case 'accessibility':
      issues = evaluateAccessibility(config, records);
      break;
    default:
      break;
  }

  const total = records.length;
  const failedRows = new Set(issues.map((item) => item.index));
  const fail = failedRows.size;
  const pass = total - fail;
  const score = total === 0 ? 100 : Math.round((pass / total) * 10000) / 100;

  return {
    ruleType,
    total,
    pass,
    fail,
    skipped,
    score,
    issues,
  };
}

/** 规则配置合法性校验，供新增/编辑规则调用 */
function validateRuleConfig(ruleType, config) {
  const errors = [];
  if (!RULE_TYPES.includes(ruleType)) {
    return [`不支持的规则类型: ${ruleType}`];
  }
  if (!config || typeof config !== 'object') {
    return ['ruleConfig 必须是对象'];
  }
  const hasField = Boolean(normalizeFieldName(config.field));
  const fields = Array.isArray(config.fields) ? config.fields.filter(Boolean) : [];

  if (ruleType === 'required') {
    if (!hasField && fields.length === 0) errors.push('必填规则需要 field 或 fields');
  }
  if (ruleType === 'unique') {
    if (!hasField && fields.length === 0) errors.push('唯一规则需要 field 或 fields');
  }
  if (ruleType === 'range') {
    if (!hasField) errors.push('区间规则需要 field');
    if (config.min === undefined && config.max === undefined) {
      errors.push('区间规则至少需要 min 或 max');
    }
  }
  if (ruleType === 'regex') {
    if (!hasField) errors.push('正则规则需要 field');
    if (!config.pattern) {
      errors.push('正则规则需要 pattern');
    } else {
      try {
        new RegExp(String(config.pattern));
      } catch {
        errors.push('pattern 不是合法正则');
      }
    }
  }
  if (ruleType === 'enum') {
    if (!hasField) errors.push('值域规则需要 field');
    if (!Array.isArray(config.values) || config.values.filter((value) => String(value).trim()).length === 0) {
      errors.push('值域规则需要非空 values');
    }
  }
  if (ruleType === 'cross_source') {
    const hasLocalField = hasField || Boolean(normalizeFieldName(config.localField ?? config.local_field));
    if (!hasLocalField) errors.push('跨源规则需要 field 或 localField');
    const sourceEntity = normalizeFieldName(
      config.sourceEntity ?? config.source_entity ?? config.referenceEntity,
    );
    const sourceField = normalizeFieldName(
      config.sourceField ?? config.source_field ?? config.referenceField,
    );
    if (!sourceEntity) errors.push('跨源规则需要 sourceEntity（被引用实体）');
    if (!sourceField) errors.push('跨源规则需要 sourceField（被引用字段）');
  }
  if (ruleType === 'timeliness') {
    if (!hasField) errors.push('时效性规则需要 field');
    const maxAgeMinutes = Number(config.maxAgeMinutes ?? config.max_age_minutes ?? 0);
    if (!Number.isFinite(maxAgeMinutes) || maxAgeMinutes <= 0) {
      errors.push('时效性规则需要 maxAgeMinutes（大于 0）');
    }
  }
  if (ruleType === 'accessibility') {
    if (!hasField && fields.length === 0) {
      errors.push('可访问性规则需要 field 或 fields');
    }
  }
  return errors;
}

module.exports = {
  RULE_TYPES,
  evaluateRule,
  validateRuleConfig,
  readField,
};
