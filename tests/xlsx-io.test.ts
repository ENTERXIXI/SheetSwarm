import { describe, expect, it } from 'vitest';
import { buildLocalDeterministicInsights } from '../src/core/ai-client';
import { buildDashboardFromTable } from '../src/core/profiler';
import type { DataTable, ExportedChartImage } from '../src/core/types';
import {
  exportWorkbookToXlsx,
  parseXlsxAllSheets,
  parseXlsxBuffer,
} from '../src/core/xlsx-io';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function createTestWorkbookBuffer(): Promise<ArrayBuffer> {
  const ExcelJSModule = await import('exceljs');
  const ExcelJS =
    (ExcelJSModule as unknown as { default?: typeof ExcelJSModule }).default ??
    ExcelJSModule;

  const wb = new ExcelJS.Workbook();

  // 1. Hidden sheet with lots of dummy cells (must be ignored!)
  const hidden = wb.addWorksheet('隐藏底稿', { state: 'hidden' });
  for (let i = 1; i <= 20; i++) {
    hidden.addRow([`H${i}`, i * 100, i * 200, i * 300]);
  }

  // 2. Small visible cover sheet (fewer cells than main sheet)
  const cover = wb.addWorksheet('说明页');
  cover.addRow(['报表说明']);
  cover.addRow(['本工作簿为脱敏测试数据']);

  // 3. Richest visible sheet with merged cells, formulas, richText, and Date cells
  const sheet = wb.addWorksheet('经营明细');
  sheet.addRow(['区域销售汇总报表（脱敏）']);
  sheet.mergeCells('A1:E1');
  sheet.addRow(['交易日期', '大区', '渠道', '销售额(元)', '备注']);

  sheet.addRow([
    new Date(Date.UTC(2026, 0, 15)),
    { richText: [{ text: '华东' }, { text: '大区' }] },
    '抖音直播',
    { formula: '1000*24', result: 24000 },
    '首周达标',
  ]);
  sheet.addRow([
    new Date(Date.UTC(2026, 0, 20)),
    null, // merged with A3:B3 vertically below (B3:B5)
    '天猫旗舰',
    { formula: '1000*18', result: 18000 },
    '日常稳定',
  ]);
  sheet.addRow([
    new Date(Date.UTC(2026, 1, 8)),
    null,
    '私域小程序',
    '¥15,500.00',
    '会员复购',
  ]);
  // Merge B3:B5 vertically so rows 4 & 5 inherit "华东大区"
  sheet.mergeCells('B3:B5');

  sheet.addRow([
    new Date(Date.UTC(2026, 1, 18)),
    '华南大区',
    '京东自营',
    { formula: '1200*20', result: 24000 },
    '大促备货',
  ]);
  sheet.addRow([
    new Date(Date.UTC(2026, 2, 10)),
    '华南大区',
    '抖音直播',
    31500,
    '春季专场',
  ]);
  // Trailing summary row should be automatically stripped by adapter
  sheet.addRow(['合计', '', '', { formula: 'SUM(D3:D7)', result: 113000 }, '']);

  const raw = await wb.xlsx.writeBuffer();
  const u8 = new Uint8Array(raw as ArrayBufferLike);
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
}

describe('L1 lazy XLSX reader (xlsx-io.ts)', () => {
  it('selects richest visible sheet, flattens merged cells, extracts formula/richText/Date values, and feeds profiler cleanly', async () => {
    const buffer = await createTestWorkbookBuffer();
    const parsed = await parseXlsxBuffer(buffer, 'sales-report.xlsx');

    expect(parsed.skippedHeaderRows).toBe(1);
    expect(parsed.warnings.some((w) => w.code === 'XLSX_SHEET_SELECTED')).toBe(true);
    expect(parsed.warnings.some((w) => w.code === 'SUMMARY_ROW_STRIPPED')).toBe(true);
    expect(parsed.table.rows).toHaveLength(5);

    const [dateCol, regionCol, channelCol, salesCol] = parsed.table.columns;
    expect(dateCol.type).toBe('date');
    expect(salesCol.type).toBe('currency');

    // Merged B3:B5 cells flattened with richText concatenated as "华东大区"
    expect(parsed.table.rows[0][regionCol.key]).toBe('华东大区');
    expect(parsed.table.rows[1][regionCol.key]).toBe('华东大区');
    expect(parsed.table.rows[2][regionCol.key]).toBe('华东大区');
    expect(parsed.table.rows[3][regionCol.key]).toBe('华南大区');

    // Formula results & dirty currency string unified
    expect(parsed.table.rows[0][salesCol.key]).toBe(24000);
    expect(parsed.table.rows[1][salesCol.key]).toBe(18000);
    expect(parsed.table.rows[2][salesCol.key]).toBe(15500);
    expect(parsed.table.rows[3][salesCol.key]).toBe(24000);
    expect(parsed.table.rows[4][salesCol.key]).toBe(31500);

    // Date objects normalized cleanly to ISO YYYY-MM-DD
    expect(parsed.table.rows[0][dateCol.key]).toBe('2026-01-15');
    expect(parsed.table.rows[4][dateCol.key]).toBe('2026-03-10');
    expect(parsed.table.rows[0][channelCol.key]).toBe('抖音直播');

    // End-to-end check with L2 profiler
    const dashboard = buildDashboardFromTable(parsed.table);
    expect(dashboard.metrics[0].value).toBe(113000);
    expect(dashboard.charts.length).toBeGreaterThanOrEqual(4);
  });

  it('throws readable Chinese error on empty or corrupted buffers', async () => {
    await expect(
      parseXlsxBuffer(new ArrayBuffer(0), 'empty.xlsx'),
    ).rejects.toThrow(/为空/);

    const junk = new TextEncoder().encode('not-a-valid-xlsx-zip-payload').buffer;
    await expect(parseXlsxBuffer(junk, 'broken.xlsx')).rejects.toThrow(
      /无法解析该 \.xlsx 文件/,
    );
  });

  it('exports a 3-sheet formula-driven .xlsx workbook verified via ExcelJS readback', async () => {
    const table: DataTable = {
      sourceName: 'export-check.csv',
      columns: [
        { key: 'col_1', label: '渠道', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '销售额', type: 'currency', originalIndex: 1 },
        { key: 'col_3', label: '=备注', type: 'string', originalIndex: 2 },
      ],
      rows: [
        { col_1: '"星耀"*24h?~直播', col_2: 12000, col_3: '=CMD|\' /C calc\'!A0' },
        { col_1: '"星耀"*24h?~直播', col_2: 8000, col_3: '+SUM(1,2)' },
        { col_1: '天猫旗舰', col_2: 15000, col_3: '正常订单' },
      ],
      auditLogs: [
        {
          rowIndex: 0,
          columnKey: 'col_2',
          rawValue: '¥12,000',
          cleanedValue: 12000,
          rule: 'currency_strip',
        },
      ],
    };

    const dashboard = buildDashboardFromTable(table);
    const insights = buildLocalDeterministicInsights(dashboard);
    const chartImages: ExportedChartImage[] = [
      {
        id: 'chart-donut',
        title: '渠道占比环图',
        subtitle: '测试图',
        kind: 'pie',
        act: 2,
        dataUrl: SAMPLE_PNG_DATA_URL,
      },
    ];

    const xlsxBytes = await exportWorkbookToXlsx({
      table,
      dashboard,
      chartImages,
      insights,
      exportedAt: '2026-12-24 12:00:00',
    });

    expect(xlsxBytes.byteLength).toBeGreaterThan(2000);

    // Read back with ExcelJS to assert exact structure, formulas, caching, security & images
    const ExcelJSModule = await import('exceljs');
    const ExcelJS =
      (ExcelJSModule as unknown as { default?: typeof ExcelJSModule }).default ??
      ExcelJSModule;
    const wb = new ExcelJS.Workbook();
    const copy = new Uint8Array(xlsxBytes.byteLength);
    copy.set(xlsxBytes);
    await wb.xlsx.load(copy.buffer);

    expect(wb.worksheets.map((ws) => ws.name)).toEqual([
      '01_清洗后明细',
      '02_智能汇总分析',
      '03_可视化看板',
    ]);

    // Sheet 1 assertions: frozen row 1, autoFilter, formula-injection escaping on header & cells
    const s1 = wb.getWorksheet('01_清洗后明细')!;
    expect(s1.views[0]?.state).toBe('frozen');
    expect((s1.views[0] as { ySplit?: number }).ySplit).toBe(1);
    expect(s1.autoFilter).toBeDefined();
    expect(s1.getRow(1).getCell(3).value).toBe("'=备注");
    expect(s1.getRow(2).getCell(3).value).toBe("'=CMD|' /C calc'!A0");
    expect(s1.getRow(3).getCell(3).value).toBe("'+SUM(1,2)");
    expect(s1.getRow(4).getCell(3).value).toBe('正常订单');

    // Sheet 2 assertions: real cross-sheet SUM, SUMIF (with escaped ~, *, ? wildcards & double quotes), COUNTIF, and cached results
    const s2 = wb.getWorksheet('02_智能汇总分析')!;
    const formulas: Array<{ formula: string; result: unknown }> = [];
    s2.eachRow((row) => {
      row.eachCell((cell) => {
        const val = cell.value as { formula?: string; result?: unknown } | null;
        if (val && typeof val === 'object' && typeof val.formula === 'string') {
          formulas.push({ formula: val.formula, result: val.result });
        }
      });
    });

    const kpiSum = formulas.find(
      (f) => f.formula.includes("SUM('01_清洗后明细'!") && f.result === 35000,
    );
    expect(kpiSum).toBeDefined();

    const escapedCriteriaToken = '"""星耀""~*24h~?~~直播"';
    const quotedSumIf = formulas.find(
      (f) =>
        f.formula.includes('SUMIF(') &&
        f.formula.includes(escapedCriteriaToken) &&
        f.result === 20000,
    );
    expect(quotedSumIf).toBeDefined();

    const countIf = formulas.find(
      (f) =>
        f.formula.includes('COUNTIF(') &&
        f.formula.includes(escapedCriteriaToken) &&
        f.result === 2,
    );
    expect(countIf).toBeDefined();

    const totalSum = formulas.find(
      (f) => /^SUM\(C\d+:C\d+\)$/.test(f.formula) && f.result === 35000,
    );
    expect(totalSum).toBeDefined();

    // Sheet 3 assertions: embedded image + insight text
    const s3 = wb.getWorksheet('03_可视化看板')!;
    expect(s3.getImages().length).toBe(1);

    let s3Text = '';
    s3.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === 'string') {
          s3Text += cell.value + '\n';
        }
      });
    });
    expect(s3Text).toContain('核心盘面总览');
    expect(s3Text).toContain('渠道占比环图');
  });

  it('labels Sheet 2 summary bottom row as Top 30 合计 when distinct categories exceed 30', async () => {
    const rows = Array.from({ length: 35 }, (_, idx) => ({
      col_1: `商户_${idx + 1}`,
      col_2: 100 + idx,
    }));
    const table: DataTable = {
      sourceName: 'many-merchants.csv',
      columns: [
        { key: 'col_1', label: '商户', type: 'string', originalIndex: 0 },
        { key: 'col_2', label: '金额', type: 'currency', originalIndex: 1 },
      ],
      rows,
      auditLogs: [],
    };
    const dashboard = buildDashboardFromTable(table);
    const bytes = await exportWorkbookToXlsx({
      table,
      dashboard,
      chartImages: [],
      insights: buildLocalDeterministicInsights(dashboard),
    });

    const ExcelJSModule = await import('exceljs');
    const ExcelJS =
      (ExcelJSModule as unknown as { default?: typeof ExcelJSModule }).default ??
      ExcelJSModule;
    const wb = new ExcelJS.Workbook();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await wb.xlsx.load(copy.buffer);

    const s2 = wb.getWorksheet('02_智能汇总分析')!;
    let foundTop30Total = false;
    s2.eachRow((row) => {
      if (row.getCell(1).value === 'Top 30 合计') {
        foundTop30Total = true;
      }
    });
    expect(foundTop30Total).toBe(true);
  });

  it('extracts all non-empty visible sheets via parseXlsxAllSheets and skips hidden or blank sheets', async () => {
    const ExcelJSModule = await import('exceljs');
    const ExcelJS =
      (ExcelJSModule as unknown as { default?: typeof ExcelJSModule }).default ??
      ExcelJSModule;

    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('空白页');
    const headerOnly = wb.addWorksheet('仅表头页');
    headerOnly.addRow(['日期', '金额']);

    const hidden = wb.addWorksheet('隐藏底表', { state: 'hidden' });
    hidden.addRow(['日期', '金额']);
    hidden.addRow(['2026-01-01', 99999]);

    const jan = wb.addWorksheet('1月华东');
    jan.addRow(['日期', '渠道', '销售额']);
    jan.addRow(['2026-01-10', '抖音', 1200]);
    jan.addRow(['2026-01-11', '天猫', 1800]);

    const feb = wb.addWorksheet('2月华东');
    feb.addRow(['日期', '渠道', '销售额']);
    feb.addRow(['2026-02-10', '抖音', 2500]);

    const raw = await wb.xlsx.writeBuffer();
    const u8 = new Uint8Array(raw as ArrayBufferLike);
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);

    const sheets = await parseXlsxAllSheets(copy.buffer, '华东月报.xlsx');
    expect(sheets).toHaveLength(2);
    expect(sheets.map((s) => s.sheetName)).toEqual(['1月华东', '2月华东']);
    expect(sheets[0].table.rows).toHaveLength(2);
    expect(sheets[1].table.rows).toHaveLength(1);
    expect(sheets[0].table.sourceName).toContain('1月华东');
    expect(sheets[1].table.sourceName).toContain('2月华东');
  });
});

