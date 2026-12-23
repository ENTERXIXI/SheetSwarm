import { describe, expect, it } from 'vitest';
import type {
  CleanAuditEntry,
  ColumnProfile,
  DashboardSpec,
  DataTable,
  SwarmEvent,
} from '../src/core/types';

describe('M0 smoke suite', () => {
  it('runs deterministic core contract checks in Node environment without DOM', () => {
    expect(typeof window).toBe('undefined');

    const audit: CleanAuditEntry = {
      rowIndex: 0,
      columnKey: 'amount',
      rawValue: '¥1,280.50',
      cleanedValue: 1280.5,
      rule: 'currency_strip',
    };

    const table: DataTable = {
      sourceName: 'smoke-fixture.csv',
      columns: [
        { key: 'category', label: '分类', type: 'string', originalIndex: 0 },
        { key: 'amount', label: '金额', type: 'currency', originalIndex: 1 },
      ],
      rows: [{ category: '餐饮', amount: 1280.5 }],
      auditLogs: [audit],
    };

    const profile: ColumnProfile = {
      key: 'amount',
      label: '金额',
      inferredType: 'currency',
      nonNullCount: 1,
      nullCount: 0,
      uniqueCount: 1,
      min: 1280.5,
      max: 1280.5,
      sum: 1280.5,
      mean: 1280.5,
      isDimension: false,
      isMetric: true,
    };

    const event: SwarmEvent = {
      id: 'evt-1',
      type: 'CLEAN_CELL',
      rowIndex: audit.rowIndex,
      columnKey: audit.columnKey,
      rawValue: audit.rawValue,
      cleanedValue: audit.cleanedValue,
      rule: audit.rule,
    };

    const dashboard: DashboardSpec = {
      title: 'Smoke Dashboard',
      sourceName: table.sourceName,
      rowCount: table.rows.length,
      columnCount: table.columns.length,
      profiles: [profile],
      metrics: [
        {
          id: 'total-amount',
          label: '总金额',
          value: 1280.5,
          formattedValue: '1,280.50',
          formula: '=SUM(B2:B2)',
        },
      ],
      charts: [
        {
          id: 'chart-1',
          kind: 'bar',
          title: '分类金额分布',
          dimensionKey: 'category',
          metricKeys: ['amount'],
        },
      ],
      events: [event],
      degradedTwoColumnMode: true,
    };

    expect(table.rows).toHaveLength(1);
    expect(table.auditLogs[0].cleanedValue).toBe(1280.5);
    expect(dashboard.metrics[0].value).toBe(1280.5);
    expect(dashboard.events[0].type).toBe('CLEAN_CELL');
  });
});
