import { describe, expect, it } from 'vitest';
import {
  appendTables,
  computeSchemaOverlap,
  joinTables,
  planAutoFusion,
  suggestJoinCandidates,
} from '../src/core/multi-table';
import { buildDashboardFromTable } from '../src/core/profiler';
import type { DataTable, WorkspaceTableItem } from '../src/core/types';

function makeWorkspaceItem(
  id: string,
  name: string,
  table: DataTable,
): WorkspaceTableItem {
  return {
    id,
    name,
    sourceFile: `${name}.csv`,
    table,
    warnings: [],
    skippedHeaderRows: 0,
    kind: 'imported',
  };
}

describe('M5 multi-table fusion engine (multi-table.ts)', () => {
  it('computes schema overlap accurately across homogeneous and heterogeneous tables', () => {
    const t1: DataTable = {
      sourceName: '1月.csv',
      columns: [
        { key: 'col_1', label: '日期', type: 'date', originalIndex: 0 },
        { key: 'col_2', label: '渠道', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '销售额', type: 'currency', originalIndex: 2 },
      ],
      rows: [],
      auditLogs: [],
    };
    const t2: DataTable = {
      sourceName: '2月.csv',
      columns: [
        { key: 'col_1', label: ' 日期 ', type: 'date', originalIndex: 0 },
        { key: 'col_2', label: '渠道', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '销售额', type: 'currency', originalIndex: 2 },
        { key: 'col_4', label: '备注', type: 'string', originalIndex: 3 },
      ],
      rows: [],
      auditLogs: [],
    };
    const t3: DataTable = {
      sourceName: '门店档案.csv',
      columns: [
        { key: 'col_1', label: '门店编码', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '城市等级', type: 'string', originalIndex: 1 },
      ],
      rows: [],
      auditLogs: [],
    };

    expect(computeSchemaOverlap([t1])).toBe(0);
    expect(computeSchemaOverlap([t1, t2])).toBeCloseTo(0.75, 5);
    expect(computeSchemaOverlap([t1, t3])).toBe(0);
  });

  it('vertically appends tables with column union, safe type merging, 来源表 conflict resolution, and auditLog remapping', () => {
    const jan: DataTable = {
      sourceName: '1月账单.csv',
      columns: [
        { key: 'col_1', label: '来源表', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '渠道', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '金额', type: 'currency', originalIndex: 2 },
        { key: 'col_4', label: '编码', type: 'number', originalIndex: 3 },
      ],
      rows: [
        { col_1: '自填A', col_2: '抖音', col_3: 1000, col_4: 101 },
        { col_1: '自填B', col_2: '天猫', col_3: 2000, col_4: 102 },
      ],
      auditLogs: [
        {
          rowIndex: 0,
          columnKey: '__header__',
          rawValue: '前置说明行',
          cleanedValue: null,
          rule: 'header_skip',
        },
        {
          rowIndex: 1,
          columnKey: 'col_3',
          rawValue: '¥2,000',
          cleanedValue: 2000,
          rule: 'currency_strip',
        },
      ],
    };

    const feb: DataTable = {
      sourceName: '2月账单.csv',
      columns: [
        { key: 'col_1', label: '渠道', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '金额', type: 'number', originalIndex: 1 },
        { key: 'col_3', label: '编码', type: 'string', originalIndex: 2 },
        { key: 'col_4', label: '活动标签', type: 'string', originalIndex: 3 },
      ],
      rows: [
        { col_1: '京东', col_2: 3500, col_3: 'A103', col_4: '年货节' },
      ],
      auditLogs: [
        {
          rowIndex: 0,
          columnKey: 'col_1',
          rawValue: ' 京东 ',
          cleanedValue: '京东',
          rule: 'trim_whitespace',
        },
      ],
    };

    const items = [
      makeWorkspaceItem('w1', '1月账单', jan),
      makeWorkspaceItem('w2', '2月账单', feb),
    ];

    const res = appendTables(items, { mergedName: 'Q1合并账单' });
    expect(res.sourceCount).toBe(2);
    expect(res.totalRows).toBe(3);
    expect(res.table.sourceName).toBe('Q1合并账单');

    // Existing "来源表" collided -> inserted column must be renamed "来源表_合并" at col 0
    expect(res.table.columns[0].label).toBe('来源表_合并');
    expect(res.table.columns.map((c) => c.label)).toEqual([
      '来源表_合并',
      '来源表',
      '渠道',
      '金额',
      '编码',
      '活动标签',
    ]);

    // Safe type merging: currency + number -> currency; number + string -> string
    const amountCol = res.table.columns.find((c) => c.label === '金额')!;
    const codeCol = res.table.columns.find((c) => c.label === '编码')!;
    const tagCol = res.table.columns.find((c) => c.label === '活动标签')!;
    expect(amountCol.type).toBe('currency');
    expect(codeCol.type).toBe('string');
    expect(tagCol.nullable).toBe(true);

    // Check padded nulls & coerced string value for number->string column
    expect(res.table.rows[0][res.table.columns[0].key]).toBe('1月账单');
    expect(res.table.rows[0][codeCol.key]).toBe('101');
    expect(res.table.rows[0][tagCol.key]).toBeNull();
    expect(res.table.rows[2][res.table.columns[0].key]).toBe('2月账单');
    expect(res.table.rows[2][tagCol.key]).toBe('年货节');

    // header_skip must be dropped; cell auditLogs remapped by rowOffset & new columnKey
    expect(res.table.auditLogs).toHaveLength(2);
    expect(res.table.auditLogs[0]).toMatchObject({
      rowIndex: 1,
      columnKey: amountCol.key,
      rule: 'currency_strip',
    });
    const channelCol = res.table.columns.find((c) => c.label === '渠道')!;
    expect(res.table.auditLogs[1]).toMatchObject({
      rowIndex: 2,
      columnKey: channelCol.key,
      rule: 'trim_whitespace',
    });

    // End-to-end check with L2 profiler
    const dashboard = buildDashboardFromTable(res.table);
    expect(dashboard.metrics[0].value).toBe(6500);
  });

  it('preserves currency type without APPEND_TYPE_COERCED when another sub-table has an all-null column typed as string', () => {
    const jan: DataTable = {
      sourceName: '1月.csv',
      columns: [
        { key: 'col_1', label: '渠道', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '退款金额', type: 'currency', originalIndex: 1 },
      ],
      rows: [
        { col_1: '抖音', col_2: 120.5 },
        { col_1: '天猫', col_2: 80 },
      ],
      auditLogs: [],
    };
    const feb: DataTable = {
      sourceName: '2月.csv',
      columns: [
        { key: 'col_1', label: '渠道', type: 'string', originalIndex: 0 },
        {
          key: 'col_2',
          label: '退款金额',
          type: 'string',
          originalIndex: 1,
          nullable: true,
        },
      ],
      rows: [
        { col_1: '抖音', col_2: null },
        { col_1: '京东', col_2: null },
      ],
      auditLogs: [],
    };

    const resForward = appendTables([
      makeWorkspaceItem('w1', '1月', jan),
      makeWorkspaceItem('w2', '2月', feb),
    ]);
    const refundColForward = resForward.table.columns.find(
      (c) => c.label === '退款金额',
    )!;
    expect(refundColForward.type).toBe('currency');
    expect(refundColForward.nullable).toBe(true);
    expect(
      resForward.warnings.some((w) => w.code === 'APPEND_TYPE_COERCED'),
    ).toBe(false);
    expect(resForward.table.rows[0][refundColForward.key]).toBe(120.5);
    expect(resForward.table.rows[2][refundColForward.key]).toBeNull();

    // Reverse order (all-null table first) should equally preserve currency
    const resReverse = appendTables([
      makeWorkspaceItem('w2', '2月', feb),
      makeWorkspaceItem('w1', '1月', jan),
    ]);
    const refundColReverse = resReverse.table.columns.find(
      (c) => c.label === '退款金额',
    )!;
    expect(refundColReverse.type).toBe('currency');
    expect(
      resReverse.warnings.some((w) => w.code === 'APPEND_TYPE_COERCED'),
    ).toBe(false);
  });

  it('throws readable Chinese error when appending fewer than 2 tables', () => {
    const single: DataTable = {
      sourceName: 'only.csv',
      columns: [{ key: 'col_1', label: 'A', type: 'string', originalIndex: 0 }],
      rows: [{ col_1: 'x' }],
      auditLogs: [],
    };
    expect(() =>
      appendTables([makeWorkspaceItem('w1', 'only', single)]),
    ).toThrow(/至少需要选择 2 张/);
  });

  it('suggests high-confidence join key candidates and performs cardinality-safe Left Join', () => {
    const orders: DataTable = {
      sourceName: '订单明细.csv',
      columns: [
        { key: 'col_1', label: '订单号', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '门店编码', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '渠道', type: 'string', originalIndex: 2 },
        { key: 'col_4', label: '金额', type: 'currency', originalIndex: 3 },
      ],
      rows: [
        { col_1: 'O-1', col_2: ' S01 ', col_3: '抖音', col_4: 100 },
        { col_1: 'O-2', col_2: 's02', col_3: '天猫', col_4: 200 },
        { col_1: 'O-3', col_2: null, col_3: '京东', col_4: 300 },
        { col_1: 'O-4', col_2: 'S99', col_3: '线下', col_4: 400 },
      ],
      auditLogs: [
        {
          rowIndex: 0,
          columnKey: 'col_4',
          rawValue: '¥100',
          cleanedValue: 100,
          rule: 'currency_strip',
        },
      ],
    };

    const stores: DataTable = {
      sourceName: '门店维表.xlsx',
      columns: [
        { key: 'col_1', label: '门店编号', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '城市', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '渠道', type: 'string', originalIndex: 2 }, // collides with left
      ],
      rows: [
        { col_1: 's01', col_2: '上海', col_3: '直营店' },
        { col_1: 'S01', col_2: '北京_重复', col_3: '加盟店' }, // duplicate key -> must NOT double-count!
        { col_1: 'S02', col_2: '杭州', col_3: '旗舰店' },
        { col_1: '', col_2: '空键行', col_3: '异常' }, // empty key -> must NOT match null left key!
      ],
      auditLogs: [],
    };

    const candidates = suggestJoinCandidates(orders, stores);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0].leftKey).toBe('col_2');
    expect(candidates[0].rightKey).toBe('col_1');
    expect(candidates[0].matchedLeftRows).toBe(2);
    expect(candidates[0].overlapRate).toBeCloseTo(2 / 3, 3);

    const joined = joinTables(orders, stores, {
      leftKey: candidates[0].leftKey,
      rightKey: candidates[0].rightKey,
    });

    // Strict Left Join row preservation
    expect(joined.stats.leftRows).toBe(4);
    expect(joined.table.rows).toHaveLength(4);
    expect(joined.stats.matchedRows).toBe(2);
    expect(joined.stats.unmatchedRows).toBe(2);
    expect(joined.stats.matchRate).toBeCloseTo(0.5, 4);
    expect(joined.stats.duplicateRightKeys).toBe(1);

    // Duplicate right key warning emitted
    expect(
      joined.warnings.some((w) => w.code === 'JOIN_DUPLICATE_RIGHT_KEYS'),
    ).toBe(true);

    // Colliding right column disambiguated with (门店维表)
    expect(joined.table.columns.map((c) => c.label)).toEqual([
      '订单号',
      '门店编码',
      '渠道',
      '金额',
      '城市',
      '渠道(门店维表)',
    ]);

    const cityCol = joined.table.columns.find((c) => c.label === '城市')!;
    const rightChannelCol = joined.table.columns.find(
      (c) => c.label === '渠道(门店维表)',
    )!;
    expect(cityCol.nullable).toBe(true);

    // Row 0 matched FIRST S01 ("上海"), NOT duplicate ("北京_重复")
    expect(joined.table.rows[0][cityCol.key]).toBe('上海');
    expect(joined.table.rows[0][rightChannelCol.key]).toBe('直营店');
    // Row 1 matched S02 ("杭州") case-insensitively
    expect(joined.table.rows[1][cityCol.key]).toBe('杭州');
    // Row 2 had null key -> MUST NOT match empty string key in right table
    expect(joined.table.rows[2][cityCol.key]).toBeNull();
    // Row 3 had S99 -> unmatched -> null
    expect(joined.table.rows[3][cityCol.key]).toBeNull();

    // Total left-table amount stays 1000 (no inflation!)
    const dashboard = buildDashboardFromTable(joined.table);
    expect(dashboard.metrics[0].value).toBe(1000);
    expect(joined.table.auditLogs).toHaveLength(1);
    expect(joined.table.auditLogs[0].rule).toBe('currency_strip');
  });

  it('plans auto-fusion as append for 2~3 homogeneous or near-homogeneous tables', () => {
    const t1: DataTable = {
      sourceName: '1月.csv',
      columns: [
        { key: 'col_1', label: '日期', type: 'date', originalIndex: 0 },
        { key: 'col_2', label: '渠道', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '销售额', type: 'currency', originalIndex: 2 },
      ],
      rows: [{ col_1: '2026-01-01', col_2: '抖音', col_3: 1000 }],
      auditLogs: [],
    };
    const t2: DataTable = {
      sourceName: '2月.csv',
      columns: [
        { key: 'col_1', label: '日期', type: 'date', originalIndex: 0 },
        { key: 'col_2', label: '渠道', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '销售额', type: 'currency', originalIndex: 2 },
        { key: 'col_4', label: '活动', type: 'string', originalIndex: 3 },
      ],
      rows: [{ col_1: '2026-02-01', col_2: '天猫', col_3: 2000, col_4: '年货节' }],
      auditLogs: [],
    };
    const t3: DataTable = {
      sourceName: '3月.csv',
      columns: [
        { key: 'col_1', label: '日期', type: 'date', originalIndex: 0 },
        { key: 'col_2', label: '渠道', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '销售额', type: 'currency', originalIndex: 2 },
      ],
      rows: [{ col_1: '2026-03-01', col_2: '京东', col_3: 3000 }],
      auditLogs: [],
    };

    const singlePlan = planAutoFusion([makeWorkspaceItem('w1', '1月', t1)]);
    expect(singlePlan.strategy).toBe('none');

    const plan2 = planAutoFusion([
      makeWorkspaceItem('w1', '1月', t1),
      makeWorkspaceItem('w2', '2月', t2),
    ]);
    expect(plan2.strategy).toBe('append');
    if (plan2.strategy === 'append') {
      expect(plan2.itemIds).toEqual(['w1', 'w2']);
      expect(plan2.overlap).toBeGreaterThanOrEqual(0.45);
    }

    const plan3 = planAutoFusion([
      makeWorkspaceItem('w1', '1月', t1),
      makeWorkspaceItem('w2', '2月', t2),
      makeWorkspaceItem('w3', '3月', t3),
    ]);
    expect(plan3.strategy).toBe('append');
    if (plan3.strategy === 'append') {
      expect(plan3.itemIds).toEqual(['w1', 'w2', 'w3']);
      expect(plan3.overlap).toBeGreaterThanOrEqual(0.45);
    }
  });

  it('plans auto-fusion as join for heterogeneous tables with a high-confidence shared key', () => {
    const orders: DataTable = {
      sourceName: '订单表.csv',
      columns: [
        { key: 'col_1', label: '订单号', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '门店编号', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '销售额', type: 'currency', originalIndex: 2 },
      ],
      rows: [
        { col_1: 'O1', col_2: 'S01', col_3: 500 },
        { col_1: 'O2', col_2: 'S02', col_3: 700 },
        { col_1: 'O3', col_2: 'S01', col_3: 900 },
        { col_1: 'O4', col_2: 'S03', col_3: 400 },
      ],
      auditLogs: [],
    };
    const stores: DataTable = {
      sourceName: '门店维表.csv',
      columns: [
        { key: 'col_1', label: '门店编号', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '城市', type: 'string', originalIndex: 1 },
        { key: 'col_3', label: '店型', type: 'string', originalIndex: 2 },
      ],
      rows: [
        { col_1: 'S01', col_2: '上海', col_3: '旗舰店' },
        { col_1: 'S02', col_2: '北京', col_3: '标准店' },
        { col_1: 'S03', col_2: '杭州', col_3: '标准店' },
      ],
      auditLogs: [],
    };

    const plan = planAutoFusion([
      makeWorkspaceItem('ws_stores', '门店维表', stores),
      makeWorkspaceItem('ws_orders', '订单表', orders),
    ]);
    expect(plan.strategy).toBe('join');
    if (plan.strategy === 'join') {
      expect(plan.leftId).toBe('ws_orders');
      expect(plan.rightId).toBe('ws_stores');
      expect(plan.candidate.overlapRate).toBeGreaterThanOrEqual(0.5);
      expect(plan.candidate.score).toBeGreaterThanOrEqual(0.55);
      expect(plan.candidate.leftLabel).toBe('门店编号');
      expect(plan.candidate.rightLabel).toBe('门店编号');
    }
  });

  it('plans auto-fusion as none for completely unrelated tables', () => {
    const weather: DataTable = {
      sourceName: '天气记录.csv',
      columns: [
        { key: 'col_1', label: '气象站', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '气温', type: 'number', originalIndex: 1 },
      ],
      rows: [
        { col_1: 'ST-01', col_2: 22.5 },
        { col_1: 'ST-02', col_2: 18.2 },
      ],
      auditLogs: [],
    };
    const hr: DataTable = {
      sourceName: '员工排班.csv',
      columns: [
        { key: 'col_1', label: '工号', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '班次', type: 'string', originalIndex: 1 },
      ],
      rows: [
        { col_1: 'EMP-101', col_2: '早班' },
        { col_1: 'EMP-102', col_2: '晚班' },
      ],
      auditLogs: [],
    };

    const plan = planAutoFusion([
      makeWorkspaceItem('w_weather', '天气记录', weather),
      makeWorkspaceItem('w_hr', '员工排班', hr),
    ]);
    expect(plan.strategy).toBe('none');
    if (plan.strategy === 'none') {
      expect(plan.reason).toContain('差异较大');
    }
  });
});

