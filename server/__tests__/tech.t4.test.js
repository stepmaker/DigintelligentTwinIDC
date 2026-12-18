/**
 * T4 变更 / 基线矩阵 / 信创债务 / 导出 / 机检 T2-T3-T7-T9-T10 / 每日任务
 * 不依赖 MySQL：查询与事务函数全部注入。
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  validateChangeInput,
  approveChange,
  executeChange,
} = require('../tech/modules/changes.js');
const { buildBaselineMatrix } = require('../tech/modules/baselines.js');
const { csvEscape, buildCsv, BOM } = require('../tech/modules/export.js');
const {
  checkBaselineUnique,
  checkProdVersionInBaseline,
  checkProdChangeApproval,
  checkXinchuangEvidence,
  checkWriteAuditCoverage,
} = require('../tech/engines/consistency.js');
const { runDailyTasks } = require('../tech/engines/daily-tasks.js');
const { isValidChecksum, mapXinchuang } = require('../tech/modules/xinchuang.js');
const { mapDebt, generateDebtNo } = require('../tech/modules/debts.js');

const HEX64 = 'a'.repeat(64);

function catchError(fn) {
  try {
    fn();
    return null;
  } catch (error) {
    return error;
  }
}

describe('T4 变更创建校验', () => {
  it('生产变更缺回滚预案 → 拒绝', () => {
    const error = catchError(() =>
      validateChangeInput(
        { environment: 'prod', changeType: 'upgrade', toVersion: '2.0.0', riskLevel: 1 },
        { criticality: 1, assetCode: 'APP-1' },
      ),
    );
    expect(error?.errorCode).toBe('OPS-4001');
    expect(error?.message).toContain('回滚预案');
  });

  it('核心资产高风险变更缺回滚预案 → 拒绝（非生产环境）', () => {
    const error = catchError(() =>
      validateChangeInput(
        { environment: 'staging', changeType: 'upgrade', toVersion: '2.0.0', riskLevel: 2 },
        { criticality: 1, assetCode: 'CORE-1' },
      ),
    );
    expect(error?.errorCode).toBe('OPS-4001');
    expect(error?.message).toContain('核心资产');
  });

  it('补全回滚预案后校验通过并归一化', () => {
    const payload = validateChangeInput(
      {
        environment: 'prod', changeType: 'upgrade', toVersion: ' 2.0.0 ',
        riskLevel: 1, rollbackPlan: '回退到 1.0.0 并恢复快照', reason: '安全修复',
      },
      { criticality: 1, assetCode: 'CORE-1' },
    );
    expect(payload.toVersion).toBe('2.0.0');
    expect(payload.riskLevel).toBe(1);
    expect(payload.rollbackPlan).toContain('回退');
  });

  it('非核心低风险非生产变更可不填回滚预案', () => {
    const payload = validateChangeInput(
      { environment: 'test', changeType: 'config', toVersion: '1.0.1', riskLevel: 3 },
      { criticality: 3, assetCode: 'APP-2' },
    );
    expect(payload.rollbackPlan).toBe('');
  });

  it('非法环境 / 变更类型 / 风险等级 → 拒绝', () => {
    expect(
      catchError(() => validateChangeInput({ environment: 'dev', changeType: 'upgrade', toVersion: '1' }, {})),
    ).toBeTruthy();
    expect(
      catchError(() => validateChangeInput({ environment: 'test', changeType: 'boom', toVersion: '1' }, {})),
    ).toBeTruthy();
    expect(
      catchError(() =>
        validateChangeInput({ environment: 'test', changeType: 'upgrade', toVersion: '1', riskLevel: 9 }, {}),
      ),
    ).toBeTruthy();
  });
});

describe('T4 基线矩阵', () => {
  const rows = [
    {
      asset_id: 1, asset_code: 'APP-1', asset_name: '应用一', criticality: 1,
      lifecycle_status: 'in_use', current_version: '1.1.0',
      baseline_id: 11, environment: 'prod', baseline_version: '1.0.0',
      enforced: 1, effective_from: '2026-12-01 00:00:00', change_no: 'CHG-1',
    },
    {
      asset_id: 1, asset_code: 'APP-1', asset_name: '应用一', criticality: 1,
      lifecycle_status: 'in_use', current_version: '1.1.0',
      baseline_id: 12, environment: 'staging', baseline_version: '1.1.0',
      enforced: 1, effective_from: '2026-12-02 00:00:00', change_no: null,
    },
    {
      asset_id: 2, asset_code: 'APP-2', asset_name: '应用二', criticality: 3,
      lifecycle_status: 'draft', current_version: null,
      baseline_id: null, environment: null, baseline_version: null,
      enforced: null, effective_from: null, change_no: null,
    },
  ];

  it('按环境填充矩阵并标记偏离', () => {
    const matrix = buildBaselineMatrix(rows, ['prod', 'staging', 'test']);
    expect(matrix.list).toHaveLength(2);
    const first = matrix.list.find((item) => item.assetId === 1);
    expect(first.cells.prod.baselineVersion).toBe('1.0.0');
    expect(first.cells.prod.drift).toBe(true);
    expect(first.cells.staging.drift).toBe(false);
    expect(first.cells.test).toBeNull();
    expect(first.driftEnvironments).toEqual(['prod']);
  });

  it('汇总口径：已纳管 / 偏离 / 未纳管', () => {
    const matrix = buildBaselineMatrix(rows, ['prod', 'staging', 'test']);
    expect(matrix.summary).toEqual({
      totalAssets: 2, baselined: 1, drifted: 1, unbaselined: 1,
    });
  });
});

describe('T4 CSV 导出', () => {
  it('逗号 / 引号 / 换行转义', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('line1\nline2')).toBe('"line1\nline2"');
    expect(csvEscape(null)).toBe('');
  });

  it('公式注入前缀', () => {
    expect(csvEscape('=1+1')).toBe("'=1+1");
    expect(csvEscape('@cmd')).toBe("'@cmd");
  });

  it('CSV 含 BOM、表头与行', () => {
    const csv = buildCsv(['编码', '名称'], ['asset_code', 'asset_name'], [
      { asset_code: 'A,1', asset_name: '应用' },
    ]);
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv).toContain('编码,名称');
    expect(csv).toContain('"A,1",应用');
  });
});

describe('T4 机检 T2 / T3 / T7 / T9 / T10', () => {
  it('T2 重复基线 → fail', async () => {
    const fail = await checkBaselineUnique(async () => [{ total: 2 }]);
    expect(fail.status).toBe('fail');
    expect(fail.failureCount).toBe(2);
    const pass = await checkBaselineUnique(async () => [{ total: 0 }]);
    expect(pass.status).toBe('pass');
  });

  it('T3 生产在用版本偏离基线 → fail', async () => {
    const result = await checkProdVersionInBaseline(async () => [{ total: 3 }]);
    expect(result.status).toBe('fail');
    expect(result.evidence).toMatchObject({ driftAssets: 3 });
  });

  it('T7 已执行生产变更缺工单 → fail', async () => {
    const result = await checkProdChangeApproval(async () => [{ total: 1 }]);
    expect(result.status).toBe('fail');
    expect(result.detail).toContain('工单');
  });

  it('T9 信创证据校验和缺失 → fail', async () => {
    const result = await checkXinchuangEvidence(async () => [{ total: 2 }]);
    expect(result.status).toBe('fail');
    expect(result.evidence).toMatchObject({ missingEvidence: 2 });
  });

  it('T10 审计对齐逐表统计', async () => {
    let index = 0;
    const queryFn = async () => {
      index += 1;
      return [{ total: index === 2 ? 1 : 0 }];
    };
    const result = await checkWriteAuditCoverage(queryFn);
    expect(result.status).toBe('fail');
    expect(result.failureCount).toBe(1);
    expect(result.evidence.byTable).toHaveProperty('tech_baseline', 1);
  });
});

describe('T4 变更审批与执行', () => {
  const pendingRow = {
    id: 5, change_no: 'CHG-20261211-0001', asset_id: 7, asset_code: 'APP-7',
    environment: 'prod', change_type: 'upgrade', from_version: '1.0.0', to_version: '2.0.0',
    risk_level: 1, rollback_plan: '回退到 1.0.0', approval_status: 'pending',
    itop_ticket_id: null, execute_status: 'pending', impact_json: { totalEdges: 2 },
    create_by: 'engineer', create_time: '2026-12-11 10:00:00',
  };

  it('审批：未配置 iTop 时降级但仍审批通过', async () => {
    let loadCount = 0;
    const queryFn = async (sql) => {
      if (/FROM tech_change c/.test(sql)) {
        loadCount += 1;
        return [loadCount === 1 ? pendingRow : { ...pendingRow, approval_status: 'approved' }];
      }
      return { affectedRows: 1 };
    };
    const result = await approveChange('CHG-20261211-0001', 'admin', {
      query: queryFn,
      createTicket: async () => ({ success: false, configured: false, reason: 'not_configured' }),
    });
    expect(result.change.approvalStatus).toBe('approved');
    expect(result.itop.success).toBe(false);
    expect(result.itop.reason).toBe('not_configured');
  });

  it('审批：重复审批被状态机拒绝', async () => {
    const approvedRow = { ...pendingRow, approval_status: 'approved' };
    const error = await approveChange('CHG-1', 'admin', {
      query: async () => [approvedRow],
      createTicket: async () => ({ success: true, ticketId: 'T-1' }),
    }).catch((err) => err);
    expect(error?.errorCode).toBe('OPS-4090');
  });

  it('执行：未审批 → 拒绝', async () => {
    const error = await executeChange('CHG-1', 'engineer', {
      query: async () => [pendingRow],
    }).catch((err) => err);
    expect(error?.errorCode).toBe('OPS-4090');
  });

  it('执行：事务内更新资产与基线，失败回滚', async () => {
    const approvedRow = { ...pendingRow, approval_status: 'approved' };
    const executed = [];
    let loadCount = 0;
    const queryFn = async (sql) => {
      if (/FROM tech_change c/.test(sql)) {
        loadCount += 1;
        return [loadCount === 1 ? approvedRow : { ...approvedRow, execute_status: 'success' }];
      }
      if (/FROM tech_asset_version/.test(sql)) return [{ id: 9 }];
      return [{ total: 0 }];
    };
    const withTransaction = async (handler) => handler({
      execute: async (sql, params) => { executed.push({ sql, params }); return [{ affectedRows: 1 }]; },
    });
    const result = await executeChange('CHG-20261211-0001', 'engineer', { query: queryFn, withTransaction });
    expect(result.change.executeStatus).toBe('success');
    expect(executed).toHaveLength(4);
    expect(executed[0].sql).toContain('UPDATE tech_asset');
    expect(executed[1].sql).toContain('INSERT INTO tech_baseline');
    expect(executed[2].sql).toContain('UPDATE tech_asset_version');
    expect(executed[3].sql).toContain('UPDATE tech_change');
  });

  it('执行：事务异常向上抛出', async () => {
    const approvedRow = { ...pendingRow, approval_status: 'approved' };
    const queryFn = async (sql) => {
      if (/FROM tech_change c/.test(sql)) return [approvedRow];
      if (/FROM tech_asset_version/.test(sql)) return [{ id: 9 }];
      return [{ total: 0 }];
    };
    const error = await executeChange('CHG-1', 'engineer', {
      query: queryFn,
      withTransaction: async () => { throw new Error('deadlock'); },
    }).catch((err) => err);
    expect(error?.message).toBe('deadlock');
  });
});

describe('T4 信创与债务', () => {
  it('校验和口径：64 位十六进制', () => {
    expect(isValidChecksum(HEX64)).toBe(true);
    expect(isValidChecksum('xyz')).toBe(false);
    expect(isValidChecksum(null)).toBe(false);
  });

  it('adapted 缺校验和 → evidenceValid=false', () => {
    const record = mapXinchuang({
      id: 1, asset_id: 2, cpu_arch: 'arm', os: 'kylin', crypto: 'gm',
      status: 'adapted', evidence_checksum: null, create_time: '2026-12-11 10:00:00',
    });
    expect(record.evidenceValid).toBe(false);
    const ok = mapXinchuang({
      id: 1, asset_id: 2, cpu_arch: 'arm', os: 'kylin', crypto: 'gm',
      status: 'not_adapted', evidence_checksum: null,
    });
    expect(ok.evidenceValid).toBe(true);
  });

  it('债务逾期与编号格式', () => {
    const debt = mapDebt({
      id: 1, debt_no: 'DEBT-1', asset_id: 2, level: 'high', description: 'x',
      due_date: '2020-01-01', status: 'open',
    });
    expect(debt.overdue).toBe(true);
    expect(generateDebtNo()).toMatch(/^DEBT-\d{8}-\d{4}$/);
  });
});

describe('T4 每日任务', () => {
  function fakeTx(acquired) {
    return async (handler) => handler({
      query: async (sql) => (String(sql).includes('GET_LOCK') ? [[{ ok: acquired ? 1 : 0 }]] : [[]]),
    });
  }

  it('拿不到租约 → 跳过', async () => {
    const result = await runDailyTasks({ withTransaction: fakeTx(false), logger: {} });
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe('lock_held');
  });

  it('三类任务汇总结果', async () => {
    const queryFn = async (sql) => {
      if (/FROM tech_asset a/.test(sql)) return [{ total: 2 }];
      if (/FROM tech_vulnerability/.test(sql)) return [{ total: 5 }];
      return { affectedRows: 3 };
    };
    const result = await runDailyTasks({
      query: queryFn, withTransaction: fakeTx(true), logger: {},
    });
    expect(result.skipped).toBe(false);
    expect(result.baselineDrift.driftAssets).toBe(2);
    expect(result.vulnOverdue.overdueVulns).toBe(5);
    expect(result.exceptions.expiredExceptions).toBe(3);
  });
});
