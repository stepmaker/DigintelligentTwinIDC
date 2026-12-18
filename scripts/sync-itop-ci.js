#!/usr/bin/env node
/**
 * CI 同步脚本：将 3d-datacenter 的机柜/设备数据同步到 iTop CMDB。
 *
 * 用法：
 *   node scripts/sync-itop-ci.js [--mode=full|incremental] [--dry-run] [--source=auto|mock|api] [--json]
 *                               [--verify] [--verify=strict]
 *
 *   --json              仅向 stdout 输出一行 JSON 结果（供接口层解析），过程日志写入 stderr
 *   --source=auto       优先读取本地 mock 数据，不可用时回退到 3d-datacenter API
 *   --verify            基础校验：确认 syncedIds 在 iTop 中全部真实存在
 *   --verify=strict     严格校验 = 基础校验 + 反向扫描：
 *                       对涉及的 iTop class，凡 external_id 不在 syncedIds 的对象都列为 orphan
 *                       适用于排查手工创建/旧版本遗留的脏对象
 *
 * 环境变量：
 *   ITOP_BASE_URL      iTop 地址（默认 http://localhost:8080）
 *   ITOP_API_USER      iTop REST 账号
 *   ITOP_API_KEY       iTop REST 密码
 *   CI_API_BASE_URL    3d-datacenter API 地址（source=api 时使用）
 *
 * 映射规则：
 *   Cabinet        → Rack            (external_id = cabinet.id, dc_external_id = cabinet.datacenterId)
 *   Device(switch) → NetworkDevice   (external_id = device.id,  cabinet_external_id = device.cabinetId)
 *   Device(server) → Server          (external_id = device.id,  cabinet_external_id = device.cabinetId)
 */

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');

// 加载本地环境变量（.env.local 覆盖 .env）
try {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  require('dotenv').config({ path: path.join(__dirname, '..', '.env.local'), override: true });
} catch {
  // dotenv 不可用时忽略，依赖系统环境变量
}

// ============================================================
// 参数解析
// ============================================================

const args = process.argv.slice(2);
const getArg = (name, def) => {
  const m = args.find((a) => a.startsWith(`--${name}=`));
  return m ? m.split('=')[1] : def;
};
const hasFlag = (name) => args.includes(`--${name}`);

const MODE = getArg('mode', 'full'); // full | incremental
const SOURCE = getArg('source', 'auto'); // auto | mock | api
const DRY_RUN = hasFlag('dry-run');
// verify 同时支持 --verify / --verify=strict，基础层永远执行；strict 只叠加反向扫描
const VERIFY_MODE = getArg('verify', hasFlag('verify') ? 'forward' : 'none');
const VERIFY = VERIFY_MODE !== 'none';
const VERIFY_STRICT = VERIFY_MODE === 'strict';
const JSON_OUT = hasFlag('json');
const STATE_FILE =
  process.env.SYNC_STATE_FILE ||
  path.join(
    process.env.AUDIT_DATA_DIR || path.join(__dirname, '..', 'data'),
    'sync-ci-state.json',
  );

/** 过程日志：JSON 模式下写入 stderr，保证 stdout 只有结果 JSON */
const out = {
  log: (...args) => (JSON_OUT ? console.error(...args) : console.log(...args)),
};

/** 输出机器可读结果（--json） */
function printResult(result) {
  if (JSON_OUT) console.log(JSON.stringify(result));
}

const ITOP_BASE_URL = (process.env.ITOP_BASE_URL || 'http://localhost:8080').replace(/\/+$/, '');
const ITOP_API_USER = process.env.ITOP_API_USER || 'workorder_api';
const ITOP_API_KEY = process.env.ITOP_API_KEY || '';
const CI_API_BASE_URL = (process.env.CI_API_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '');

// ============================================================
// iTop REST 封装
// ============================================================

function itopRequest(operation, params = {}) {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams();
    body.set('version', '1.3');
    body.set('auth_user', ITOP_API_USER);
    body.set('auth_pwd', ITOP_API_KEY);
    body.set('json_data', JSON.stringify({ operation, ...params }));

    const url = new URL(`${ITOP_BASE_URL}/webservices/rest.php`);
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'Content-Length': Buffer.byteLength(body.toString()),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            // iTop REST：code=0 表示成功，非 0 为错误
            if (parsed.code !== undefined && parsed.code !== 0) {
              reject(new Error(`iTop 错误 [code=${parsed.code}]: ${parsed.message || JSON.stringify(parsed)}`));
              return;
            }
            resolve(parsed);
          } catch {
            reject(new Error(`iTop 返回非 JSON: ${data.slice(0, 200)}`));
          }
        });
      },
    );
    req.on('error', reject);
    req.write(body.toString());
    req.end();
  });
}

/**
 * 按 external_id 查找 iTop 对象
 * 返回 { hit, reason, key }：
 *   reason = 'found'        命中
 *            | 'missing'    类存在但 external_id 没匹配（iTop 返回空 objects）
 *            | 'itop_error' iTop 非 0 code（类不存在/鉴权失败）
 *            | 'network'    请求级异常（网络/DNS/超时）
 */
async function findByExternalId(itopClass, externalId) {
  try {
    const res = await itopRequest('core/get', {
      class: itopClass,
      key: `SELECT ${itopClass} WHERE external_id = '${externalId.replace(/'/g, "\\'")}'`,
      output_fields: 'id',
    });
    if (!res.objects) return { hit: false, reason: 'missing', key: null };
    const keys = Object.keys(res.objects);
    if (keys.length === 0) return { hit: false, reason: 'missing', key: null };
    return { hit: true, reason: 'found', key: res.objects[keys[0]].key };
  } catch (e) {
    const msg = e && (e.message || e);
    // itopRequest 内部把 iTop 非 0 code 包装成 Error
    if (typeof msg === 'string' && msg.toLowerCase().includes('itop')) {
      return { hit: false, reason: 'itop_error', key: null };
    }
    return { hit: false, reason: 'network', key: null };
  }
}

/**
 * 反向扫描 strict 层：对给定 class，拉取所有带 external_id 的对象，
 * 排除已在 syncedIds 里的，剩下的就是 orphan
 */
async function scanOrphans(itopClass, syncedExternalIds) {
  try {
    const res = await itopRequest('core/get', {
      class: itopClass,
      key: `SELECT ${itopClass}`,
      output_fields: 'external_id,name',
    });
    if (!res.objects) return [];
    const orphans = [];
    for (const [k, obj] of Object.entries(res.objects)) {
      const extId = obj?.fields?.external_id;
      if (!extId) continue; // 没有 external_id 的对象不是我们同步的，忽略
      if (syncedExternalIds.has(extId)) continue;
      orphans.push({ key: k, external_id: extId, name: obj.fields?.name || '' });
    }
    return orphans;
  } catch (e) {
    const msg = e && (e.message || e);
    out.log(`[verify:strict] 扫描 ${itopClass} 失败: ${msg}`);
    return [];
  }
}

// ============================================================
// 数据源：mock（直接读取 TS mock 文件）
// ============================================================

async function loadFromMock() {
  // 使用 ts-node 加载 mock 数据文件
  try {
    require('ts-node/register/transpile-only');
  } catch {
    throw new Error('缺少 ts-node 依赖，请运行 npm install');
  }

  const cabinetMod = require(path.join(__dirname, '..', 'mock', 'cabinet.mock.ts'));
  const deviceMod = require(path.join(__dirname, '..', 'mock', 'device.mock.ts'));
  const tplMod = require(path.join(__dirname, '..', 'mock', 'deviceTemplate.mock.ts'));

  // cabinet.mock.ts 导出 cabinets 数组
  const cabinets = cabinetMod.cabinets || cabinetMod.default?.cabinets || [];
  // device.mock.ts 导出 devicesData（= devices 的引用）
  const devices = deviceMod.devicesData || deviceMod.devices || deviceMod.default || [];
  // deviceTemplate.mock.ts 导出 deviceTemplates
  const templates = tplMod.deviceTemplates || tplMod.default?.deviceTemplates || [];

  return { cabinets, devices, templates };
}

// ============================================================
// 数据源：API（调用 3d-datacenter 的接口）
// ============================================================

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    lib
      .get(url, (res) => {
        let data = '';
        res.on('data', (c) => {
          data += c;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            reject(new Error(`API 返回非 JSON: ${data.slice(0, 200)}`));
          }
        });
      })
      .on('error', reject);
  });
}

async function loadFromApi() {
  const [cabRes, devRes, tplRes] = await Promise.all([
    httpGet(`${CI_API_BASE_URL}/api/idc/cabinets?pageSize=1000`),
    httpGet(`${CI_API_BASE_URL}/api/idc/devices?pageSize=1000`),
    httpGet(`${CI_API_BASE_URL}/api/idc/device-templates?pageSize=1000`),
  ]);
  return {
    cabinets: cabRes?.data ?? cabRes ?? [],
    devices: devRes?.data ?? devRes ?? [],
    templates: tplRes?.data ?? tplRes ?? [],
  };
}

/**
 * 解析数据源：auto 模式优先本地 mock（研发/构建机），
 * 若缺少 ts-node 或 mock 文件（如生产运行时镜像），自动回退到 API。
 */
async function loadSource() {
  if (SOURCE === 'api') return { source: 'api', ...(await loadFromApi()) };
  try {
    return { source: 'mock', ...(await loadFromMock()) };
  } catch (e) {
    if (SOURCE === 'mock') throw e;
    out.log(`[sync-itop-ci] 本地 mock 不可用（${e.message}），回退 API 数据源`);
    return { source: 'api', ...(await loadFromApi()) };
  }
}

// ============================================================
// 映射
// ============================================================

const DEFAULT_ORG_ID = '1'; // iTop 默认组织 ID

function cabinetToRack(cab) {
  return {
    name: cab.name || cab.code || cab.id,
    external_id: String(cab.id),
    dc_external_id: cab.datacenterId || '',
    org_id: DEFAULT_ORG_ID,
    serialnumber: cab.code || '',
    nb_u: cab.uHeight || 42,
  };
}

function deviceCategoryToItopClass(templates, device) {
  const tpl = templates.find((t) => t.id === device.templateId);
  const cat = tpl?.category || 'server';
  if (cat === 'switch' || cat === 'router' || cat === 'firewall') {
    return 'NetworkDevice';
  }
  return 'Server';
}

// 设备类别 → iTop NetworkDeviceType ID
const NETWORK_TYPE_MAP = {
  switch: '31',
  router: '29',
  firewall: '27',
};

function deviceToItop(device, itopClass, templates) {
  // iTop 的 Server/NetworkDevice 无直接 IP 字段，IP 存 description 备用
  const ipNote = device.managementIp ? `管理IP: ${device.managementIp}` : '';
  const tpl = templates.find((t) => t.id === device.templateId);
  const fields = {
    name: device.name || device.assetCode || device.id,
    external_id: String(device.id),
    cabinet_external_id: device.cabinetId || '',
    org_id: DEFAULT_ORG_ID,
    serialnumber: device.serialNumber || '',
    asset_number: device.assetCode || '',
    description: ipNote,
  };
  if (itopClass === 'NetworkDevice') {
    const typeId = NETWORK_TYPE_MAP[tpl?.category] || '31';
    fields.networkdevicetype_id = typeId;
  }
  return fields;
}

// ============================================================
// 同步单个 CI
// ============================================================

async function syncOne(itopClass, externalId, fields, stats) {
  try {
    const existingKey = await findByExternalId(itopClass, externalId);
    if (existingKey) {
      if (DRY_RUN) {
        stats.updated.push(`${itopClass}::${externalId}`);
      } else {
        await itopRequest('core/update', {
          class: itopClass,
          key: existingKey,
          fields,
          comment: 'CI 同步更新',
        });
        stats.updated.push(`${itopClass}::${externalId}`);
      }
    } else {
      if (DRY_RUN) {
        stats.created.push(`${itopClass}::${externalId}`);
      } else {
        await itopRequest('core/create', {
          class: itopClass,
          fields,
          comment: 'CI 同步创建',
        });
        stats.created.push(`${itopClass}::${externalId}`);
      }
    }
  } catch (e) {
    stats.failed.push(`${itopClass}::${externalId}: ${e.message}`);
  }
}

// ============================================================
// 校验模式（分层）：
//   基础层（永远执行）——确认 syncedIds 在 iTop 中真实存在
//     并把异常分为 'missing'（external_id 对不上） / 'itop_error'（类不存在/鉴权）
//     / 'network'（请求级异常）/ 'malformed'（syncedIds 自身格式坏）
//   strict 层（--verify=strict 叠加）——反向扫描：凡 external_id 不在 syncedIds 的
//     对象都列为 orphan，排查手工创建/旧版本遗留的脏对象
// ============================================================

async function verifySynced(state) {
  const ids = state.syncedIds || [];
  out.log(
    `[verify] 待校验 ${ids.length} 条同步记录  模式=${VERIFY_MODE}  strict=${VERIFY_STRICT}`,
  );

  // -------- 基础层（必经路径，不能被开关短路）--------
  const result = {
    total: ids.length,
    present: 0,
    missing: 0,
    errors: { malformed: 0, itop_error: 0, network: 0 },
    missingList: [],
    perClass: {},
  };
  const byClass = new Map(); // class → Set(extIds)，strict 层复用

  for (const entry of ids) {
    const idx = entry.indexOf(':');
    if (idx <= 0 || idx === entry.length - 1) {
      result.errors.malformed++;
      continue;
    }
    const itopClass = entry.slice(0, idx);
    const extId = entry.slice(idx + 1);
    const r = await findByExternalId(itopClass, extId);
    const per = (byClass.get(itopClass) || new Set());
    per.add(extId);
    byClass.set(itopClass, per);
    let clsStat = result.perClass[itopClass];
    if (!clsStat) {
      clsStat = { total: 0, present: 0, missing: 0, errors: 0 };
      result.perClass[itopClass] = clsStat;
    }
    clsStat.total++;
    if (r.hit) {
      result.present++;
      clsStat.present++;
    } else if (r.reason === 'missing') {
      result.missing++;
      clsStat.missing++;
      result.missingList.push({ entry, reason: 'missing' });
    } else {
      // itop_error / network → 计入 errors
      result.errors[r.reason] = (result.errors[r.reason] || 0) + 1;
      clsStat.errors++;
      result.missingList.push({ entry, reason: r.reason });
    }
  }

  // -------- strict 层（叠加 orphans 扫描，不覆盖基础层）--------
  const orphans = [];
  if (VERIFY_STRICT) {
    out.log(`[verify:strict] 开始反向扫描 iTop 预置对象...`);
    const classNames = Array.from(byClass.keys());
    out.log(`[verify:strict] 涉及 class: ${classNames.join(', ')}`);
    for (const cls of classNames) {
      const extSet = byClass.get(cls);
      const clsOrphans = await scanOrphans(cls, extSet);
      for (const o of clsOrphans) orphans.push({ itopClass: cls, ...o });
    }
  }

  // 决定 exitCode：基础层的 missing / errors 必定失败；strict 层的 orphans 叠加
  const baseFailure =
    result.missing > 0 ||
    result.errors.malformed > 0 ||
    result.errors.itop_error > 0 ||
    result.errors.network > 0;
  const orphanFailure = VERIFY_STRICT && orphans.length > 0;
  const overallOk = !baseFailure && !orphanFailure;

  // -------- 日志 --------
  out.log('');
  out.log('========== 校验结果 ==========');
  out.log(`存在: ${result.present}`);
  out.log(`缺失(external_id 对不上): ${result.missing}`);
  out.log(
    `异常(格式坏/itop 报错/网络): ${result.errors.malformed + result.errors.itop_error + result.errors.network}` +
      (VERIFY_STRICT ? `  orphan=${orphans.length}` : ''),
  );
  // 每个 class 的统计
  for (const [cls, stat] of Object.entries(result.perClass)) {
    out.log(
      `  ${cls.padEnd(15)} present=${stat.present}/${stat.total}` +
        (stat.missing ? `  missing=${stat.missing}` : '') +
        (stat.errors ? `  errors=${stat.errors}` : ''),
    );
  }
  if (result.missingList.length > 0) {
    out.log('--- 基础层异常明细 (前 20) ---');
    result.missingList
      .slice(0, 20)
      .forEach((m) => {
        out.log(`  ${m.reason.padEnd(10)} ${m.entry}`);
      });
  }
  if (VERIFY_STRICT && orphans.length > 0) {
    out.log('--- strict orphan 明细 (前 20) ---');
    orphans.slice(0, 20).forEach((o) => {
      out.log(
        `  ${o.itopClass.padEnd(15)} external_id=${o.external_id.padEnd(25)} name=${o.name}`,
      );
    });
  }
  out.log('==============================');

  // -------- JSON 输出 --------
  const output = {
    ok: overallOk,
    mode: `verify${VERIFY_STRICT ? ':strict' : ''}`,
    total: result.total,
    present: result.present,
    missing: result.missing,
    errors: result.errors,
    missingList: result.missingList.slice(0, 20),
  };
  if (VERIFY_STRICT) {
    output.orphans = orphans.slice(0, 50);
    output.orphanCount = orphans.length;
  }
  printResult(output);

  return overallOk;
}

// ============================================================
// 主流程
// ============================================================

(async () => {
  const startedAt = new Date().toISOString();
  out.log(
    `[sync-itop-ci] 模式=${MODE} 数据源=${SOURCE} dry-run=${DRY_RUN} verify=${VERIFY_MODE}`,
  );
  out.log(`[sync-itop-ci] iTop=${ITOP_BASE_URL}`);

  // 加载状态文件
  let state = { lastSyncAt: null, syncedIds: [] };
  if (fs.existsSync(STATE_FILE)) {
    try {
      state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    } catch {
      state = { lastSyncAt: null, syncedIds: [] };
    }
  }

  // 校验模式：只校验不写入
  if (VERIFY) {
    const allOk = await verifySynced(state);
    process.exitCode = allOk ? 0 : 1;
    return;
  }

  // 加载 CI 数据（auto 模式支持 mock → API 自动回退）
  const source = await loadSource();
  out.log(
    `[sync-itop-ci] 数据源=${source.source}，加载机柜 ${source.cabinets.length} 台，设备 ${source.devices.length} 台`,
  );

  // 增量模式才加载已有状态；全量模式从空集合开始，避免旧条目残留
  const syncedSet = new Set(MODE === 'incremental' ? state.syncedIds || [] : []);
  const stats = { created: [], updated: [], skipped: [], failed: [] };

  // 1) 同步机柜 → Rack
  for (const cab of source.cabinets) {
    const extId = String(cab.id);
    if (MODE === 'incremental' && syncedSet.has(`Rack:${extId}`)) {
      stats.skipped.push(`Rack::${extId}`);
      continue;
    }
    await syncOne('Rack', extId, cabinetToRack(cab), stats);
    syncedSet.add(`Rack:${extId}`);
  }

  // 2) 同步设备 → Server / NetworkDevice
  for (const dev of source.devices) {
    const extId = String(dev.id);
    const itopClass = deviceCategoryToItopClass(source.templates, dev);
    const stateKey = `${itopClass}:${extId}`;
    if (MODE === 'incremental' && syncedSet.has(stateKey)) {
      stats.skipped.push(`${itopClass}::${extId}`);
      continue;
    }
    await syncOne(itopClass, extId, deviceToItop(dev, itopClass, source.templates), stats);
    syncedSet.add(stateKey);
  }

  const finishedAt = new Date().toISOString();

  // 保存状态
  if (!DRY_RUN) {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(
      STATE_FILE,
      JSON.stringify({ lastSyncAt: finishedAt, syncedIds: Array.from(syncedSet) }, null, 2),
    );
  }

  // 输出统计
  out.log('');
  out.log('========== 同步结果 ==========');
  out.log(`创建: ${stats.created.length}`);
  out.log(`更新: ${stats.updated.length}`);
  out.log(`跳过: ${stats.skipped.length}`);
  out.log(`失败: ${stats.failed.length}`);
  if (stats.failed.length > 0) {
    out.log('--- 失败明细 ---');
    stats.failed.forEach((f) => {
      out.log(`  ${f}`);
    });
  }
  out.log('==============================');

  printResult({
    ok: stats.failed.length === 0,
    mode: MODE,
    source: source.source,
    dryRun: DRY_RUN,
    startedAt,
    finishedAt,
    cabinets: source.cabinets.length,
    devices: source.devices.length,
    created: stats.created.length,
    updated: stats.updated.length,
    skipped: stats.skipped.length,
    failed: stats.failed.length,
    failures: stats.failed.slice(0, 20),
  });

  if (stats.failed.length > 0) process.exitCode = 1;
})().catch((e) => {
  console.error('[sync-itop-ci] 致命错误:', e.message);
  printResult({ ok: false, mode: MODE, error: e.message });
  process.exitCode = 1;
});
