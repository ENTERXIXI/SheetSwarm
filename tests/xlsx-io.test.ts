import { describe, expect, it } from 'vitest';
import { buildDashboardFromTable } from '../src/core/profiler';
import { parseXlsxBuffer } from '../src/core/xlsx-io';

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
});
