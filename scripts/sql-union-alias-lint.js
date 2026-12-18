#!/usr/bin/env node
/**
 * 仿真 SQL UNION / 派生表别名一致性 Lint（P1-3）
 *
 * 校验两类常见错误：
 *   1. 派生表（子查询）内未定义外层引用的列别名，例如 `) v` 后引用 `v.item_label`，
 *      但子查询第一条 SELECT 未写 `AS item_label` —— 会报 Unknown column。
 *   2. 同一 UNION ALL 链各分支的 SELECT 列数不一致。
 *
 * 用法：node scripts/sql-union-alias-lint.js [文件或目录...]
 * 默认扫描 simdata/*.sql。退出码 0 通过；1 有问题。
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SIMDATA_DIR = path.join(ROOT, 'simdata');

/** 去除注释与字符串字面量，保留长度以便定位行号的原文本单独处理 */
function sanitize(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
    .replace(/(^|[\s;])--[^\n]*/g, (m) => `${m[0] ?? ''}${' '.repeat(Math.max(0, m.length - 1))}`)
    .replace(/'([^'\\]|\\.)*'/g, (m) => `'${' '.repeat(Math.max(0, m.length - 2))}'`);
}

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

function collectFiles(targets) {
  if (targets.length === 0) targets = [SIMDATA_DIR];
  const files = [];
  for (const target of targets) {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(target)) {
        if (name.endsWith('.sql')) files.push(path.join(target, name));
      }
    } else {
      files.push(target);
    }
  }
  return files.sort();
}

/** 找到与 index 处 ')' 匹配的 '(' 下标（已 sanitize 的文本） */
function matchOpenParen(text, closeIndex) {
  let depth = 0;
  for (let i = closeIndex; i >= 0; i -= 1) {
    const ch = text[i];
    if (ch === ')') depth += 1;
    else if (ch === '(') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * 语句边界：按当前 DELIMITER 切分（sanitize 后字符串已清空，安全）
 * 兼容 `DELIMITER //` 的存储过程体，避免按内部 ';' 把过程体拆断后误报。
 */
function splitStatements(text) {
  const statements = [];
  let delimiter = ';';
  let start = 0;
  let i = 0;
  while (i < text.length) {
    // DELIMITER 指令只能出现在语句起始（前面仅有空白）
    if (text.slice(start, i).trim() === '') {
      const directive = text.slice(i).match(/^DELIMITER\s+(\S+)[^\n]*/i);
      if (directive) {
        delimiter = directive[1];
        i += directive[0].length;
        start = i;
        continue;
      }
    }
    if (text.startsWith(delimiter, i)) {
      const body = text.slice(start, i);
      if (body.trim()) statements.push({ text: body, offset: start });
      i += delimiter.length;
      start = i;
      continue;
    }
    i += 1;
  }
  if (text.slice(start).trim()) statements.push({ text: text.slice(start), offset: start });
  return statements;
}

/** 在给定文本中按顶层逗号切分 */
function splitTopLevel(text, separator = ',') {
  const items = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth += 1;
    if (ch === ')' || ch === ']') depth -= 1;
    if (ch === separator && depth === 0) {
      items.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  items.push(current);
  return items.map((item) => item.trim()).filter(Boolean);
}

/** 提取 SELECT 列表（到第一个顶层 FROM 为止）并在顶层逗号切分 */
function selectItems(branch) {
  const match = branch.match(/\bSELECT\b/i);
  if (!match) return [];
  const fromIndex = findTopLevelKeyword(branch, 'FROM', match.index + match[0].length);
  const list = branch.slice(match.index + match[0].length, fromIndex === -1 ? undefined : fromIndex);
  return splitTopLevel(list);
}

function findTopLevelKeyword(text, keyword, fromIndex = 0) {
  let depth = 0;
  const upper = text.toUpperCase();
  for (let i = fromIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (depth === 0 && upper.startsWith(keyword, i)) {
      const before = text[i - 1];
      const after = text[i + keyword.length];
      if ((!before || /[\s(]/u.test(before)) && (!after || /[\s(]/u.test(after))) return i;
    }
  }
  return -1;
}

/** 提取 UNION ALL 链（顶层）各分支 */
function unionChains(statement) {
  const chains = [];
  const upper = statement.toUpperCase();
  let depth = 0;
  const unionOffsets = [];
  for (let i = 0; i < statement.length; i += 1) {
    const ch = statement[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (depth === 0 && upper.startsWith('UNION ALL', i)) {
      unionOffsets.push(i);
      i += 'UNION ALL'.length - 1;
    }
  }
  if (unionOffsets.length === 0) return chains;

  const firstSelect = findTopLevelKeyword(statement, 'SELECT');
  if (firstSelect === -1) return chains;
  const boundaries = [firstSelect, ...unionOffsets.map((offset) => offset + 'UNION ALL'.length)];
  const ends = [...unionOffsets, statement.length];
  for (let i = 0; i < boundaries.length; i += 1) {
    chains.push(statement.slice(boundaries[i], ends[i]));
  }
  return chains;
}

function aliasOfSelectItem(item) {
  const match = item.match(/\bAS\s+`?([A-Za-z_][A-Za-z0-9_]*)$/i);
  return match ? match[1] : null;
}

/** 匹配 INSERT ... (列清单) VALUES (行), (行)... 并返回列数与每行的值个数 */
function insertRowCounts(statement) {
  const header = statement.match(/INSERT\s+(?:IGNORE\s+)?INTO\s+[`\w.]+\s*\(/i);
  if (!header) return null;
  const open = header.index + header[0].length - 1;
  const close = findMatchingParen(statement, open);
  if (close === -1) return null;
  const columns = splitTopLevel(statement.slice(open + 1, close));
  const rest = statement.slice(close + 1);
  const valuesMatch = rest.match(/^\s*VALUES\s*/i);
  if (!valuesMatch) return null;
  const rawValuesText = rest.slice(valuesMatch[0].length);
  // INSERT ... SELECT 形态：VALUES 关键字不在（如整体为 SELECT）时跳过，避免误判
  if (/\bSELECT\b/i.test(rawValuesText.split(';')[0])) return null;
  // 截断 ON DUPLICATE KEY UPDATE 子句，避免其中的 VALUES(col) 被当作数据行
  const onDupRe = /\bON\s+DUPLICATE\s+KEY\s+UPDATE\b/gi;
  let cut = rawValuesText.length;
  for (let m = onDupRe.exec(rawValuesText); m; m = onDupRe.exec(rawValuesText)) {
    let depth = 0;
    for (let i = 0; i < m.index; i += 1) {
      if (rawValuesText[i] === '(') depth += 1;
      else if (rawValuesText[i] === ')') depth -= 1;
    }
    if (depth === 0) {
      cut = m.index;
      break;
    }
  }
  const valuesText = rawValuesText.slice(0, cut);
  const rows = [];
  let i = 0;
  while (i < valuesText.length) {
    if (valuesText[i] === '(') {
      const end = findMatchingParen(valuesText, i);
      if (end === -1) break;
      rows.push(splitTopLevel(valuesText.slice(i + 1, end)).length);
      i = end + 1;
    } else if (valuesText[i] === ';') break;
    else i += 1;
  }
  return { columns: columns.length, rows };
}

function findMatchingParen(text, openIndex) {
  let depth = 0;
  let quote = null;
  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** 存储过程/函数/触发器：拆出 BEGIN 之后的语句体按 ';' 分段，避免跨语句误连 UNION 链 */
function lintUnits(statement) {
  if (!/^\s*CREATE\s+(?:DEFINER\s*=\s*\S+\s+)?(?:PROCEDURE|FUNCTION|TRIGGER)\b/i.test(statement)) {
    return [statement];
  }
  const begin = statement.search(/\bBEGIN\b/i);
  if (begin === -1) return [];
  return statement
    .slice(begin)
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean);
}

function lintStatement(statementText) {
  const issues = [];
  const statements = splitStatements(statementText);

  for (const statement of statements) {
    for (const unit of lintUnits(statement.text)) {
      lintUnit(unit, issues);
    }
  }

  return issues;
}

function lintUnit(text, issues) {
    // ---- 规则 1：派生表别名列被外层引用但子查询未定义 ----
    const derivedRe = /\)\s*(?:AS\s+)?`?([A-Za-z_][A-Za-z0-9_]*)`?/g;
    let match = derivedRe.exec(text);
    while (match) {
      // 排除函数调用/列名紧跟括号的误判：检查前面是否为 FROM/JOIN/CROSS JOIN 结尾的括号
      const openIndex = matchOpenParen(text, match.index);
      const aliasName = match[1].toUpperCase();
      const reserved = new Set([
        'FROM',
        'JOIN',
        'SELECT',
        'WHERE',
        'GROUP',
        'ORDER',
        'VALUES',
        'ON',
        'AND',
        'OR',
        'UNION',
        'SET',
        'LIMIT',
        'INTO',
      ]);
      if (openIndex !== -1 && !reserved.has(aliasName)) {
        const inner = text.slice(openIndex + 1, match.index);
        // 仅处理子查询派生表
        if (/\bSELECT\b/i.test(inner)) {
          const defined = new Set();
          for (const sub of inner.matchAll(/\bAS\s+`?([A-Za-z_][A-Za-z0-9_]*)`?/gi)) {
            defined.add(sub[1]);
          }
          // 裸列（如 SELECT d.day_offset）同样构成输出列
          for (const ref of inner.matchAll(/\.\s*`?([A-Za-z_][A-Za-z0-9_]*)`?/g)) {
            defined.add(ref[1]);
          }
          // 引用范围：本语句内派生表之后的文本
          const tail = text.slice(match.index + match[0].length);
          const refSuffix = '`?([A-Za-z_][A-Za-z0-9_]*)`?';
          const refRe = new RegExp(`\\b${match[1]}\\.${refSuffix}`, 'g');
          for (const ref of tail.matchAll(refRe)) {
            const column = ref[1];
            if (!defined.has(column)) {
              issues.push({
                rule: 'derived-alias',
                message: `派生表 ${match[1]} 引用了未定义别名 ${match[1]}.${column}（子查询需写 AS ${column}）`,
              });
            }
          }
        }
      }
      match = derivedRe.exec(text);
    }

    // ---- 规则 2：UNION ALL 各分支列数一致 ----
    const branches = unionChains(text);
    if (branches.length > 1) {
      const counts = branches.map((branch) => selectItems(branch).length);
      const expected = counts[0];
      counts.forEach((count, index) => {
        if (count !== expected) {
          issues.push({
            rule: 'union-column-count',
            message: `UNION ALL 第 ${index + 1} 分支列数 ${count} 与首分支 ${expected} 不一致`,
          });
        }
      });
    }
    // ---- 规则 3：INSERT 显式列清单与 VALUES 行值个数一致 ----
    const rowCounts = insertRowCounts(text);
    if (rowCounts) {
      rowCounts.rows.forEach((count, idx) => {
        if (count !== rowCounts.columns) {
          issues.push({
            rule: 'values-count',
            message: `INSERT 第 ${idx + 1} 行有 ${count} 个值，列清单为 ${rowCounts.columns} 列`,
          });
        }
      });
    }
}

function main() {
  const targets = process.argv.slice(2);
  const files = collectFiles(targets);
  let total = 0;
  let cleanCount = 0;

  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    const sanitized = sanitize(raw);
    const issues = lintStatement(sanitized);
    if (issues.length === 0) {
      cleanCount += 1;
      continue;
    }
    total += issues.length;
    console.error(`[sql-lint] ${path.relative(ROOT, file)}`);
    for (const issue of issues) {
      console.error(`  - [${issue.rule}] ${issue.message}`);
    }
  }

  console.log(`[sql-lint] 扫描 ${files.length} 个文件，${cleanCount} 个通过，${total} 处问题`);
  if (total > 0) process.exitCode = 1;
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[sql-lint] 执行失败: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  sanitize,
  splitStatements,
  selectItems,
  unionChains,
  lintStatement,
  lineAt,
  matchOpenParen,
};
