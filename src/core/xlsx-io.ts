/**
 * L1 Lazy-Loaded XLSX Reader (Pure TypeScript, zero DOM/Window/Canvas/node:*).
 * ExcelJS is strictly loaded on-demand via dynamic `await import('exceljs')`
 * so the initial Web bundle stays lean.
 */

import { buildTableFromMatrix, type MatrixBuildOutput } from './adapter';
import type {
  CellValue,
  ColumnMeta,
  IngestWarning,
  WorkbookExportPayload,
} from './types';

interface CellRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

function columnLettersToNumber(letters: string): number {
  let num = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    num = num * 26 + (upper.charCodeAt(i) - 64);
  }
  return num;
}

function parseA1Range(rangeStr: string): CellRange | null {
  const match = rangeStr
    .trim()
    .match(/^\$?([A-Za-z]+)\$?(\d+)(?::\$?([A-Za-z]+)\$?(\d+))?$/);
  if (!match) {
    return null;
  }
  const c1 = columnLettersToNumber(match[1]);
  const r1 = Number(match[2]);
  const c2 = match[3] ? columnLettersToNumber(match[3]) : c1;
  const r2 = match[4] ? Number(match[4]) : r1;
  return {
    top: Math.min(r1, r2),
    left: Math.min(c1, c2),
    bottom: Math.max(r1, r2),
    right: Math.max(c1, c2),
  };
}

function extractExcelCellValue(raw: unknown): unknown {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (raw instanceof Date) {
    return raw;
  }
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
    return raw;
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;

    // Error object (e.g. { error: '#DIV/0!' })
    if ('error' in obj) {
      return null;
    }

    // Formula cell: prefer evaluated result
    if ('formula' in obj || 'sharedFormula' in obj || 'result' in obj) {
      if (obj.result !== undefined && obj.result !== null) {
        return extractExcelCellValue(obj.result);
      }
      return null;
    }

    // Rich text cell: concatenate text segments
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((seg) => {
          if (seg && typeof seg === 'object' && 'text' in seg) {
            return String((seg as { text?: unknown }).text ?? '');
          }
          return '';
        })
        .join('');
    }

    // Hyperlink cell: prefer display text
    if ('hyperlink' in obj) {
      if ('text' in obj && obj.text !== undefined) {
        return extractExcelCellValue(obj.text);
      }
      return typeof obj.hyperlink === 'string' ? obj.hyperlink : null;
    }

    if ('text' in obj && typeof obj.text === 'string') {
      return obj.text;
    }
  }

  return String(raw);
}

function isNonEmptyMatrixValue(v: unknown): boolean {
  if (v === null || v === undefined) {
    return false;
  }
  if (typeof v === 'string') {
    return v.trim().length > 0;
  }
  return true;
}

interface ExcelWorksheetLike {
  name: string;
  state?: string;
  rowCount: number;
  columnCount: number;
  model?: { merges?: string[] };
  _merges?: Record<string, unknown>;
  getRow: (rowNumber: number) => {
    cellCount?: number;
    eachCell: (
      options: { includeEmpty: boolean },
      callback: (cell: { value: unknown }, colNumber: number) => void,
    ) => void;
  };
}

interface ExcelWorkbookLike {
  worksheets: ExcelWorksheetLike[];
  xlsx: {
    load: (data: ArrayBuffer) => Promise<unknown>;
  };
}

function countPopulatedCells(sheet: ExcelWorksheetLike): number {
  let count = 0;
  const maxRows = sheet.rowCount || 0;
  for (let r = 1; r <= maxRows; r++) {
    const row = sheet.getRow(r);
    row.eachCell({ includeEmpty: false }, (cell) => {
      const val = extractExcelCellValue(cell.value);
      if (isNonEmptyMatrixValue(val)) {
        count++;
      }
    });
  }
  return count;
}

function getMergeRanges(sheet: ExcelWorksheetLike): CellRange[] {
  const rawMerges = new Set<string>();
  if (Array.isArray(sheet.model?.merges)) {
    for (const m of sheet.model.merges) {
      if (typeof m === 'string') {
        rawMerges.add(m);
      }
    }
  }
  if (sheet._merges && typeof sheet._merges === 'object') {
    for (const key of Object.keys(sheet._merges)) {
      const entry = sheet._merges[key] as { model?: { top?: number; left?: number; bottom?: number; right?: number } } | undefined;
      if (entry && entry.model && typeof entry.model.top === 'number') {
        // Handled below if not already in merges
      }
      if (key.includes(':')) {
        rawMerges.add(key);
      }
    }
  }

  const ranges: CellRange[] = [];
  for (const str of rawMerges) {
    const parsed = parseA1Range(str);
    if (parsed) {
      ranges.push(parsed);
    }
  }

  // Fallback for ExcelJS internal _merges keyed by top-left cell address (e.g. "A1")
  if (ranges.length === 0 && sheet._merges && typeof sheet._merges === 'object') {
    for (const entry of Object.values(sheet._merges)) {
      const rec = entry as {
        model?: { top: number; left: number; bottom: number; right: number };
        top?: number;
        left?: number;
        bottom?: number;
        right?: number;
      } | null;
      const box = rec?.model ?? rec;
      if (
        box &&
        typeof box.top === 'number' &&
        typeof box.left === 'number' &&
        typeof box.bottom === 'number' &&
        typeof box.right === 'number'
      ) {
        ranges.push({
          top: box.top,
          left: box.left,
          bottom: box.bottom,
          right: box.right,
        });
      }
    }
  }

  return ranges;
}

function worksheetToMatrix(sheet: ExcelWorksheetLike): unknown[][] {
  const merges = getMergeRanges(sheet);

  let maxRow = sheet.rowCount || 0;
  let maxCol = sheet.columnCount || 0;
  for (const range of merges) {
    if (range.bottom > maxRow) maxRow = range.bottom;
    if (range.right > maxCol) maxCol = range.right;
  }

  if (maxRow === 0 || maxCol === 0) {
    return [];
  }

  const matrix: unknown[][] = Array.from({ length: maxRow }, () =>
    new Array<unknown>(maxCol).fill(null),
  );

  for (let r = 1; r <= maxRow; r++) {
    const row = sheet.getRow(r);
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      if (colNumber >= 1) {
        if (colNumber > maxCol) {
          maxCol = colNumber;
        }
        const extracted = extractExcelCellValue(cell.value);
        matrix[r - 1][colNumber - 1] = extracted;
      }
    });
  }

  // Flatten merged cell ranges by propagating top-left master value across the merged box
  for (const range of merges) {
    const masterValue = matrix[range.top - 1]?.[range.left - 1] ?? null;
    for (let r = range.top; r <= range.bottom; r++) {
      for (let c = range.left; c <= range.right; c++) {
        if (!matrix[r - 1]) {
          matrix[r - 1] = new Array<unknown>(maxCol).fill(null);
        }
        matrix[r - 1][c - 1] = masterValue;
      }
    }
  }

  // Normalize row lengths
  for (let r = 0; r < matrix.length; r++) {
    if (matrix[r].length < maxCol) {
      while (matrix[r].length < maxCol) {
        matrix[r].push(null);
      }
    }
  }

  return matrix;
}

export interface XlsxSheetParseOutput extends MatrixBuildOutput {
  sheetName: string;
}

async function loadExcelWorkbook(buffer: ArrayBuffer): Promise<ExcelWorkbookLike> {
  if (!buffer || buffer.byteLength === 0) {
    throw new Error('Excel 文件内容为空，请重新选择有效的 .xlsx 文件。');
  }

  const ExcelJSModule = await import('exceljs');
  const rawMod = ExcelJSModule as unknown as {
    Workbook?: new () => ExcelWorkbookLike;
    default?: {
      Workbook?: new () => ExcelWorkbookLike;
      default?: { Workbook?: new () => ExcelWorkbookLike };
    };
  };

  const WorkbookCtor =
    rawMod.Workbook ??
    rawMod.default?.Workbook ??
    rawMod.default?.default?.Workbook;
  if (typeof WorkbookCtor !== 'function') {
    throw new Error('ExcelJS 模块加载失败，无法初始化工作簿解析器。');
  }

  const workbook = new WorkbookCtor();
  try {
    await workbook.xlsx.load(buffer);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`无法解析该 .xlsx 文件（可能已损坏或受密码保护）：${detail}`);
  }
  return workbook;
}

/**
 * Lazily load ExcelJS and parse an `.xlsx` ArrayBuffer into a unified cleaned DataTable.
 */
export async function parseXlsxBuffer(
  buffer: ArrayBuffer,
  sourceName: string,
): Promise<MatrixBuildOutput> {
  const workbook = await loadExcelWorkbook(buffer);

  const visibleSheets = workbook.worksheets.filter(
    (ws) => ws.state !== 'hidden' && ws.state !== 'veryHidden',
  );

  if (visibleSheets.length === 0) {
    throw new Error('该 Excel 工作簿不包含可见工作表，请检查文件内容。');
  }

  let bestSheet = visibleSheets[0];
  let bestCellCount = -1;
  for (const sheet of visibleSheets) {
    const count = countPopulatedCells(sheet);
    if (count > bestCellCount) {
      bestCellCount = count;
      bestSheet = sheet;
    }
  }

  if (bestCellCount <= 0) {
    throw new Error('工作表为空，未检测到有效单元格数据。');
  }

  const matrix = worksheetToMatrix(bestSheet);
  const built = buildTableFromMatrix(matrix, sourceName);

  const warnings: IngestWarning[] = [...built.warnings];
  if (visibleSheets.length > 1) {
    warnings.unshift({
      code: 'XLSX_SHEET_SELECTED',
      message: `工作簿含 ${visibleSheets.length} 个可见工作表，已自动选取数据最丰富的「${bestSheet.name}」`,
    });
  }

  return {
    ...built,
    warnings,
  };
}

/**
 * Lazily load ExcelJS and parse ALL non-empty visible worksheets in an `.xlsx` workbook.
 * Hidden sheets and completely empty or header-only sheets are skipped.
 */
export async function parseXlsxAllSheets(
  buffer: ArrayBuffer,
  sourceName: string,
): Promise<XlsxSheetParseOutput[]> {
  const workbook = await loadExcelWorkbook(buffer);

  const visibleSheets = workbook.worksheets.filter(
    (ws) => ws.state !== 'hidden' && ws.state !== 'veryHidden',
  );

  if (visibleSheets.length === 0) {
    throw new Error('该 Excel 工作簿不包含可见工作表，请检查文件内容。');
  }

  const results: XlsxSheetParseOutput[] = [];
  for (const sheet of visibleSheets) {
    if (countPopulatedCells(sheet) <= 0) {
      continue;
    }
    const matrix = worksheetToMatrix(sheet);
    if (matrix.length === 0) {
      continue;
    }
    try {
      const built = buildTableFromMatrix(matrix, sourceName);
      results.push({
        sheetName: sheet.name,
        ...built,
      });
    } catch {
      // Skip sheets without valid detail rows (e.g. blank title-only sheets)
    }
  }

  if (results.length === 0) {
    throw new Error('工作簿未检测到包含有效明细数据的工作表，请检查文件内容。');
  }

  if (results.length > 1) {
    for (const item of results) {
      item.table = {
        ...item.table,
        sourceName: `${item.table.sourceName} · ${item.sheetName}`,
      };
    }
  }

  return results;
}

/* ============================================================================
 * M3 Lazy-Loaded 3-Sheet Formula Workbook Exporter (01_清洗后明细 / 02_智能汇总分析 / 03_可视化看板)
 * ============================================================================ */

const SHEET1_NAME = '01_清洗后明细';
const SHEET2_NAME = '02_智能汇总分析';
const SHEET3_NAME = '03_可视化看板';
const SCALE_FACTOR = 10000;

interface ExcelCellWriteLike {
  value: unknown;
  numFmt?: string;
  font?: Record<string, unknown>;
  fill?: Record<string, unknown>;
  alignment?: Record<string, unknown>;
  border?: Record<string, unknown>;
}

interface ExcelRowWriteLike {
  height?: number;
  getCell: (col: number) => ExcelCellWriteLike;
}

interface ExcelWorksheetWriteLike {
  views: Array<Record<string, unknown>>;
  autoFilter?: string | { from: { row: number; column: number }; to: { row: number; column: number } };
  columns: Array<{ key?: string; width?: number }>;
  getColumn: (col: number) => { width?: number };
  getRow: (row: number) => ExcelRowWriteLike;
  addRow: (values: unknown[]) => ExcelRowWriteLike;
  mergeCells: (range: string) => void;
  addImage: (
    imageId: number,
    range: { tl: { col: number; row: number }; ext: { width: number; height: number } },
  ) => void;
}

interface ExcelWorkbookWriteLike {
  creator?: string;
  created?: Date;
  modified?: Date;
  addWorksheet: (name: string, options?: Record<string, unknown>) => ExcelWorksheetWriteLike;
  addImage: (options: { base64: string; extension: 'png' | 'jpeg' | 'gif' }) => number;
  xlsx: {
    writeBuffer: () => Promise<ArrayBuffer | Uint8Array>;
  };
}

function columnIndexToLetter(index: number): string {
  let n = index;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

function round4(n: number): number {
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.round((n + Number.EPSILON) * SCALE_FACTOR) / SCALE_FACTOR;
}

function toScaledInt(n: number): number {
  if (!Number.isFinite(n)) {
    return 0;
  }
  return Math.round(n * SCALE_FACTOR);
}

/**
 * Prevent Excel CSV/XLSX formula injection on user-supplied plain string cells
 * starting with `=`, `+`, `-`, or `@`.
 */
export function sanitizeExcelTextCell(value: string): string {
  if (/^[\t\r\n]*[=+\-@]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function escapeExcelCriteriaWildcards(value: string): string {
  return value.replace(/~/g, '~~').replace(/\*/g, '~*').replace(/\?/g, '~?');
}

function escapeExcelFormulaString(value: string): string {
  return value.replace(/"/g, '""');
}

function numFmtForColumn(col: ColumnMeta): string | undefined {
  if (col.type === 'currency') return '¥#,##0.00;-"¥"#,##0.00;"¥"0.00';
  if (col.type === 'percent') return '0.0%';
  if (col.type === 'number') return '#,##0.####';
  return undefined;
}

function estimateDisplayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    width += ch.charCodeAt(0) > 127 ? 2.1 : 1.05;
  }
  return width;
}

/**
 * Qualify bare A1 ranges in a KPI formula (e.g. `=SUM(E2:E19)`) with `'01_清洗后明细'!`
 * while preserving quoted string literals untouched.
 */
function qualifyFormulaForSheet1(rawFormula: string): string {
  const body = rawFormula.trim().replace(/^=+/, '');
  if (!body) {
    return '';
  }

  let out = '';
  let inQuotes = false;
  let token = '';

  const flushToken = () => {
    if (!token) return;
    out += token.replace(
      /(^|[^!'A-Za-z0-9_])(\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+)/g,
      `$1'${SHEET1_NAME}'!$2`,
    );
    token = '';
  };

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') {
      if (!inQuotes) {
        flushToken();
        inQuotes = true;
        out += ch;
      } else if (body[i + 1] === '"') {
        out += '""';
        i++;
      } else {
        inQuotes = false;
        out += ch;
      }
    } else if (inQuotes) {
      out += ch;
    } else {
      token += ch;
    }
  }
  flushToken();
  return out;
}

function thinBorder(): Record<string, unknown> {
  const side = { style: 'thin', color: { argb: 'FFE2E8F0' } };
  return { top: side, left: side, bottom: side, right: side };
}

function applyHeaderStyle(cell: ExcelCellWriteLike, alignRight = false): void {
  cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  cell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E293B' },
  };
  cell.alignment = {
    vertical: 'middle',
    horizontal: alignRight ? 'right' : 'left',
  };
  cell.border = thinBorder();
}

function resolveSummaryColumns(payload: WorkbookExportPayload): {
  primaryDim: ColumnMeta;
  primaryMetric: ColumnMeta | undefined;
} {
  const { table, dashboard, overrides } = payload;
  const colByKey = new Map(table.columns.map((c) => [c.key, c]));

  const desiredMetricKey =
    overrides?.primaryMetricKey ?? dashboard.resolvedMapping?.primaryMetricKey;
  const desiredDimKey =
    overrides?.primaryDimensionKey ?? dashboard.resolvedMapping?.primaryDimensionKey;

  const isNumeric = (c: ColumnMeta | undefined): c is ColumnMeta =>
    Boolean(c && (c.type === 'currency' || c.type === 'number' || c.type === 'percent'));

  const primaryMetric =
    (desiredMetricKey && isNumeric(colByKey.get(desiredMetricKey))
      ? colByKey.get(desiredMetricKey)
      : undefined) ??
    table.columns.find((c) => {
      const p = dashboard.profiles.find((pr) => pr.key === c.key);
      return p?.isMetric && c.type === 'currency';
    }) ??
    table.columns.find((c) => {
      const p = dashboard.profiles.find((pr) => pr.key === c.key);
      return p?.isMetric;
    }) ??
    table.columns.find((c) => isNumeric(c));

  const primaryDim =
    (desiredDimKey ? colByKey.get(desiredDimKey) : undefined) ??
    table.columns.find((c) => {
      const p = dashboard.profiles.find((pr) => pr.key === c.key);
      return p?.isDimension && c.type !== 'date';
    }) ??
    table.columns.find((c) => c.key !== primaryMetric?.key) ??
    table.columns[0];

  return { primaryDim, primaryMetric };
}

/**
 * Lazily load ExcelJS and generate a 3-sheet formula-driven `.xlsx` workbook:
 * - Sheet 1 `01_清洗后明细`: frozen header, autoFilter, numFmt, zebra/cleaned/anomaly fills, anti-formula-injection
 * - Sheet 2 `02_智能汇总分析`: cross-sheet KPI formulas + Top 30 SUMIF/COUNTIF/share table + SUM total row
 * - Sheet 3 `03_可视化看板`: title, scale, insights summary (AI preferred) + 2-column 2x PNG charts
 */
export async function exportWorkbookToXlsx(
  payload: WorkbookExportPayload,
): Promise<Uint8Array> {
  const { table, dashboard, chartImages, insights, aiSummaryText } = payload;
  if (!table.columns.length) {
    throw new Error('当前数据表不包含有效列，无法导出工作簿。');
  }

  const ExcelJSModule = await import('exceljs');
  const rawMod = ExcelJSModule as unknown as {
    Workbook?: new () => ExcelWorkbookWriteLike;
    default?: {
      Workbook?: new () => ExcelWorkbookWriteLike;
      default?: { Workbook?: new () => ExcelWorkbookWriteLike };
    };
  };

  const WorkbookCtor =
    rawMod.Workbook ??
    rawMod.default?.Workbook ??
    rawMod.default?.default?.Workbook;
  if (typeof WorkbookCtor !== 'function') {
    throw new Error('ExcelJS 模块加载失败，无法生成 .xlsx 工作簿。');
  }

  const workbook = new WorkbookCtor();
  workbook.creator = 'SheetSwarm';
  const now = new Date();
  workbook.created = now;
  workbook.modified = now;

  const exportedAt =
    payload.exportedAt ?? now.toISOString().replace('T', ' ').slice(0, 19);

  // =========================================================================
  // Sheet 1: 01_清洗后明细
  // =========================================================================
  const sheet1 = workbook.addWorksheet(SHEET1_NAME);
  sheet1.views = [{ state: 'frozen', ySplit: 1 }];

  const cleanedSet = new Set<string>();
  for (const log of table.auditLogs) {
    if (log.rule !== 'header_skip') {
      cleanedSet.add(`${log.rowIndex}:${log.columnKey}`);
    }
  }

  const anomalySet = new Set<string>();
  for (const evt of dashboard.events) {
    if (evt.type === 'FLAG_ANOMALY') {
      anomalySet.add(`${evt.rowIndex}:${evt.columnKey}`);
    }
  }

  const colWidths = table.columns.map((c) =>
    Math.max(12, estimateDisplayWidth(sanitizeExcelTextCell(c.label)) + 4),
  );

  // Header Row (also sanitized against formula injection)
  const headerRow = sheet1.addRow(
    table.columns.map((c) => sanitizeExcelTextCell(c.label)),
  );
  headerRow.height = 24;
  table.columns.forEach((col, idx) => {
    const isNum =
      col.type === 'currency' || col.type === 'number' || col.type === 'percent';
    applyHeaderStyle(headerRow.getCell(idx + 1), isNum);
  });

  // Detail Rows
  for (let r = 0; r < table.rows.length; r++) {
    const srcRow = table.rows[r];
    const rowValues = table.columns.map((col, cIdx) => {
      const val: CellValue | undefined = srcRow[col.key];
      if (val === null || val === undefined) {
        return null;
      }
      if (typeof val === 'string') {
        const safeText = sanitizeExcelTextCell(val);
        colWidths[cIdx] = Math.min(
          38,
          Math.max(colWidths[cIdx], estimateDisplayWidth(safeText) + 3),
        );
        return safeText;
      }
      if (typeof val === 'number') {
        colWidths[cIdx] = Math.min(
          38,
          Math.max(colWidths[cIdx], String(val).length + 5),
        );
        return val;
      }
      return val;
    });

    const excelRow = sheet1.addRow(rowValues);
    excelRow.height = 20;

    table.columns.forEach((col, cIdx) => {
      const cell = excelRow.getCell(cIdx + 1);
      const cellKey = `${r}:${col.key}`;
      const fmt = numFmtForColumn(col);
      if (fmt && typeof rowValues[cIdx] === 'number') {
        cell.numFmt = fmt;
      }

      const isNum =
        col.type === 'currency' || col.type === 'number' || col.type === 'percent';
      cell.alignment = {
        vertical: 'middle',
        horizontal: isNum ? 'right' : 'left',
      };
      cell.border = thinBorder();

      if (anomalySet.has(cellKey)) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFFFF7ED' },
        };
        cell.font = { bold: true, color: { argb: 'FFC2410C' }, size: 10.5 };
      } else if (cleanedSet.has(cellKey)) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFECFDF5' },
        };
        cell.font = { bold: true, color: { argb: 'FF047857' }, size: 10.5 };
      } else if (r % 2 === 1) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' },
        };
        cell.font = { color: { argb: 'FF0F172A' }, size: 10.5 };
      } else {
        cell.font = { color: { argb: 'FF0F172A' }, size: 10.5 };
      }
    });
  }

  sheet1.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: Math.max(table.columns.length, 1) },
  };
  colWidths.forEach((w, idx) => {
    sheet1.getColumn(idx + 1).width = Math.ceil(w);
  });

  // =========================================================================
  // Sheet 2: 02_智能汇总分析
  // =========================================================================
  const sheet2 = workbook.addWorksheet(SHEET2_NAME);
  sheet2.views = [{ state: 'frozen', ySplit: 1 }];

  // Title banner
  const s2TitleRow = sheet2.addRow([
    `${dashboard.title} · 智能汇总分析（真 Excel 跨表公式）`,
  ]);
  s2TitleRow.height = 28;
  sheet2.mergeCells('A1:E1');
  const s2TitleCell = s2TitleRow.getCell(1);
  s2TitleCell.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
  s2TitleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1D4ED8' },
  };
  s2TitleCell.alignment = { vertical: 'middle', horizontal: 'left' };

  const s2MetaRow = sheet2.addRow([
    `数据源：${table.sourceName}  |  有效行数：${table.rows.length} 行 × ${table.columns.length} 列  |  导出时间：${exportedAt}`,
  ]);
  s2MetaRow.height = 20;
  sheet2.mergeCells('A2:E2');
  s2MetaRow.getCell(1).font = { size: 10, color: { argb: 'FF475569' } };

  sheet2.addRow([]);

  // Upper Section: Core KPI Overview
  const kpiHeader = sheet2.addRow(['核心 KPI 指标', '公式计算结果', '显示值', '跨表 Excel 公式', '备注']);
  kpiHeader.height = 23;
  [1, 2, 3, 4, 5].forEach((c) => applyHeaderStyle(kpiHeader.getCell(c), c === 2 || c === 3));

  for (const metric of dashboard.metrics) {
    const qualified = metric.formula ? qualifyFormulaForSheet1(metric.formula) : '';
    const isPct = metric.formattedValue.trim().endsWith('%');
    const isCurrency =
      metric.formattedValue.trim().startsWith('¥') ||
      metric.formattedValue.trim().startsWith('-¥');
    const cachedResult = isPct ? round4(metric.value / 100) : metric.value;

    const row = sheet2.addRow([
      metric.label,
      qualified ? { formula: qualified, result: cachedResult } : cachedResult,
      metric.formattedValue,
      qualified ? sanitizeExcelTextCell(`=${qualified}`) : '—',
      '100% 跨表动态公式联动',
    ]);
    row.height = 21;

    const valCell = row.getCell(2);
    if (isPct) {
      valCell.numFmt = '0.0%';
    } else if (isCurrency) {
      valCell.numFmt = '¥#,##0.00;-"¥"#,##0.00;"¥"0.00';
    } else {
      valCell.numFmt = '#,##0.####';
    }
    valCell.font = { bold: true, color: { argb: 'FF0F172A' }, size: 11 };
    valCell.alignment = { vertical: 'middle', horizontal: 'right' };

    row.getCell(1).font = { bold: true, color: { argb: 'FF1E293B' }, size: 10.5 };
    row.getCell(3).alignment = { vertical: 'middle', horizontal: 'right' };
    row.getCell(4).font = { color: { argb: 'FF2563EB' }, size: 9.5 };
    row.getCell(5).font = { color: { argb: 'FF64748B' }, size: 9.5 };
    [1, 2, 3, 4, 5].forEach((c) => {
      row.getCell(c).border = thinBorder();
    });
  }

  sheet2.addRow([]);

  // Lower Section: Top 30 Primary Dimension Aggregation Table with SUMIF / COUNTIF
  const { primaryDim, primaryMetric } = resolveSummaryColumns(payload);
  const dimLetter = columnIndexToLetter(primaryDim.originalIndex);
  const metricLetter = primaryMetric
    ? columnIndexToLetter(primaryMetric.originalIndex)
    : null;
  const detailEndRow = table.rows.length + 1;

  const summaryBannerRowNum = 4 + dashboard.metrics.length + 2;
  const summaryTitleRow = sheet2.addRow([
    `按「${primaryDim.label}」分类汇总 Top 30（SUMIF / COUNTIF 动态公式）`,
  ]);
  summaryTitleRow.height = 24;
  sheet2.mergeCells(`A${summaryBannerRowNum}:E${summaryBannerRowNum}`);
  const stCell = summaryTitleRow.getCell(1);
  stCell.font = { bold: true, size: 11.5, color: { argb: 'FF1E3A8A' } };
  stCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFEFF6FF' },
  };
  stCell.alignment = { vertical: 'middle', horizontal: 'left' };

  const sumHeader = sheet2.addRow([
    primaryDim.label,
    '记录条数',
    primaryMetric ? `${primaryMetric.label}汇总` : '记录汇总',
    '占比',
    primaryMetric ? `均单${primaryMetric.label}` : '单条均值',
  ]);
  sumHeader.height = 23;
  [1, 2, 3, 4, 5].forEach((c) => applyHeaderStyle(sumHeader.getCell(c), c > 1));

  // Deterministically aggregate rows by exact Sheet 1 representation of primaryDim
  const grouped = new Map<
    string,
    { displayLabel: string; criteriaValue: string; count: number; scaledSum: number }
  >();

  for (const row of table.rows) {
    const rawDim = row[primaryDim.key];
    let criteriaValue = '';
    let displayLabel = '(空值)';

    if (rawDim !== null && rawDim !== undefined && String(rawDim).trim() !== '') {
      const str = String(rawDim);
      criteriaValue = typeof rawDim === 'string' ? sanitizeExcelTextCell(str) : str;
      displayLabel = criteriaValue;
    }

    const entry = grouped.get(criteriaValue) ?? {
      displayLabel,
      criteriaValue,
      count: 0,
      scaledSum: 0,
    };
    entry.count += 1;
    if (primaryMetric) {
      const numVal = row[primaryMetric.key];
      if (typeof numVal === 'number' && Number.isFinite(numVal)) {
        entry.scaledSum += toScaledInt(numVal);
      }
    } else {
      entry.scaledSum += SCALE_FACTOR;
    }
    grouped.set(criteriaValue, entry);
  }

  const topCategories = Array.from(grouped.values())
    .sort((a, b) => Math.abs(b.scaledSum) - Math.abs(a.scaledSum) || b.count - a.count)
    .slice(0, 30);

  const hasSummaryRows = topCategories.length > 0;
  const firstSummaryRow = summaryBannerRowNum + 2;
  const lastSummaryRow = hasSummaryRows
    ? firstSummaryRow + topCategories.length - 1
    : firstSummaryRow;
  const totalRowNum = hasSummaryRows ? lastSummaryRow + 1 : firstSummaryRow;
  const totalRowLabel = grouped.size > 30 ? 'Top 30 合计' : '总计';

  const totalCount = topCategories.reduce((acc, item) => acc + item.count, 0);
  const totalScaledSum = topCategories.reduce((acc, item) => acc + item.scaledSum, 0);
  const totalSumValue = round4(totalScaledSum / SCALE_FACTOR);

  const dimRange = `'${SHEET1_NAME}'!$${dimLetter}$2:$${dimLetter}$${detailEndRow}`;
  const metricRange = metricLetter
    ? `'${SHEET1_NAME}'!$${metricLetter}$2:$${metricLetter}$${detailEndRow}`
    : null;
  const metricNumFmt = primaryMetric ? numFmtForColumn(primaryMetric) : '#,##0';

  topCategories.forEach((item, idx) => {
    const rNum = firstSummaryRow + idx;
    const escapedCriteria = escapeExcelFormulaString(
      escapeExcelCriteriaWildcards(item.criteriaValue),
    );
    const sumValue = round4(item.scaledSum / SCALE_FACTOR);
    const shareResult =
      Math.abs(totalSumValue) > 1e-9 ? round4(sumValue / totalSumValue) : 0;
    const avgResult = item.count > 0 ? round4(sumValue / item.count) : 0;

    const countFormula = `COUNTIF(${dimRange},"${escapedCriteria}")`;
    const sumFormula = metricRange
      ? `SUMIF(${dimRange},"${escapedCriteria}",${metricRange})`
      : countFormula;
    const shareFormula = `IF($C$${totalRowNum}=0,0,C${rNum}/$C$${totalRowNum})`;
    const avgFormula = `IF(B${rNum}=0,0,C${rNum}/B${rNum})`;

    const row = sheet2.addRow([
      item.displayLabel,
      { formula: countFormula, result: item.count },
      { formula: sumFormula, result: sumValue },
      { formula: shareFormula, result: shareResult },
      { formula: avgFormula, result: avgResult },
    ]);
    row.height = 20;

    row.getCell(2).numFmt = '#,##0';
    if (metricNumFmt) {
      row.getCell(3).numFmt = metricNumFmt;
      row.getCell(5).numFmt = metricNumFmt;
    }
    row.getCell(4).numFmt = '0.0%';

    [1, 2, 3, 4, 5].forEach((c) => {
      const cell = row.getCell(c);
      cell.alignment = { vertical: 'middle', horizontal: c > 1 ? 'right' : 'left' };
      cell.border = thinBorder();
      if (idx % 2 === 1) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF8FAFC' },
        };
      }
    });
  });

  // Total Row (guards empty summary table against circular self-reference)
  const totalShareResult = Math.abs(totalSumValue) > 1e-9 ? 1 : 0;
  const totalAvgResult = totalCount > 0 ? round4(totalSumValue / totalCount) : 0;
  const totalRow = sheet2.addRow(
    hasSummaryRows
      ? [
          totalRowLabel,
          { formula: `SUM(B${firstSummaryRow}:B${lastSummaryRow})`, result: totalCount },
          { formula: `SUM(C${firstSummaryRow}:C${lastSummaryRow})`, result: totalSumValue },
          { formula: `SUM(D${firstSummaryRow}:D${lastSummaryRow})`, result: totalShareResult },
          {
            formula: `IF(B${totalRowNum}=0,0,C${totalRowNum}/B${totalRowNum})`,
            result: totalAvgResult,
          },
        ]
      : [totalRowLabel, 0, 0, 0, 0],
  );
  totalRow.height = 23;
  totalRow.getCell(2).numFmt = '#,##0';
  if (metricNumFmt) {
    totalRow.getCell(3).numFmt = metricNumFmt;
    totalRow.getCell(5).numFmt = metricNumFmt;
  }
  totalRow.getCell(4).numFmt = '0.0%';
  [1, 2, 3, 4, 5].forEach((c) => {
    const cell = totalRow.getCell(c);
    cell.font = { bold: true, color: { argb: 'FF0F172A' }, size: 11 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE2E8F0' },
    };
    cell.alignment = { vertical: 'middle', horizontal: c > 1 ? 'right' : 'left' };
    cell.border = thinBorder();
  });

  sheet2.getColumn(1).width = 24;
  sheet2.getColumn(2).width = 18;
  sheet2.getColumn(3).width = 22;
  sheet2.getColumn(4).width = 40;
  sheet2.getColumn(5).width = 22;

  // =========================================================================
  // Sheet 3: 03_可视化看板
  // =========================================================================
  const sheet3 = workbook.addWorksheet(SHEET3_NAME);
  for (let c = 1; c <= 16; c++) {
    sheet3.getColumn(c).width = 11;
  }

  const s3Title = sheet3.addRow([`${dashboard.title} · 可视化经营看板`]);
  s3Title.height = 30;
  sheet3.mergeCells('A1:P1');
  const s3TitleCell = s3Title.getCell(1);
  s3TitleCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  s3TitleCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F172A' },
  };
  s3TitleCell.alignment = { vertical: 'middle', horizontal: 'left' };

  const s3Meta = sheet3.addRow([
    `数据源：${table.sourceName}  |  数据规模：${dashboard.rowCount} 行 × ${dashboard.columnCount} 列  |  图表数量：${chartImages.length} 张  |  导出时间：${exportedAt}`,
  ]);
  s3Meta.height = 20;
  sheet3.mergeCells('A2:P2');
  s3Meta.getCell(1).font = { size: 10, color: { argb: 'FF475569' } };

  let cursorRow = 4;
  const trimmedAi = aiSummaryText?.trim() ?? '';

  const insightHeadRow = sheet3.getRow(cursorRow);
  insightHeadRow.height = 23;
  sheet3.mergeCells(`A${cursorRow}:P${cursorRow}`);
  const ihCell = insightHeadRow.getCell(1);
  ihCell.value = trimmedAi
    ? '经营洞察摘要（脱敏 AI 洞察优先）'
    : '经营洞察摘要（本地确定性引擎）';
  ihCell.font = { bold: true, size: 11.5, color: { argb: 'FF1D4ED8' } };
  ihCell.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFEFF6FF' },
  };
  ihCell.alignment = { vertical: 'middle', horizontal: 'left' };
  cursorRow += 1;

  if (trimmedAi) {
    const aiLines = trimmedAi
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const mergedText = aiLines.join('\n');
    const aiRow = sheet3.getRow(cursorRow);
    aiRow.height = Math.min(180, Math.max(44, aiLines.length * 19 + 14));
    sheet3.mergeCells(`A${cursorRow}:P${cursorRow}`);
    const cell = aiRow.getCell(1);
    cell.value = sanitizeExcelTextCell(mergedText);
    cell.font = { size: 10.5, color: { argb: 'FF1E293B' } };
    cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
    cell.border = thinBorder();
    cursorRow += 2;
  } else {
    const displayInsights =
      insights.length > 0
        ? insights
        : [
            {
              id: 'fallback-insight',
              category: 'overview' as const,
              title: '数据概览',
              detail: `共完成 ${dashboard.rowCount} 行 × ${dashboard.columnCount} 列确定性汇总分析。`,
            },
          ];

    for (const item of displayInsights) {
      const r = sheet3.getRow(cursorRow);
      r.height = 34;
      sheet3.mergeCells(`A${cursorRow}:P${cursorRow}`);
      const cell = r.getCell(1);
      cell.value = sanitizeExcelTextCell(`【${item.title}】${item.detail}`);
      cell.font = { size: 10.5, color: { argb: 'FF1E293B' } };
      cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF8FAFC' },
      };
      cell.border = thinBorder();
      cursorRow += 1;
    }
    cursorRow += 1;
  }

  // Embed 2x High-DPI PNG chart images in a neat 2-column layout
  const validImages = chartImages.filter((img) =>
    /^data:image\/(?:png|jpeg);base64,/i.test(img.dataUrl.trim()),
  );

  const imgWidthPx = 560;
  const imgHeightPx = 310;
  const rowSpanPerChart = 18;

  validImages.forEach((img, idx) => {
    const colSlot = idx % 2; // 0 = left (cols A..H), 1 = right (cols I..P)
    const rowSlot = Math.floor(idx / 2);
    const titleRowNum = cursorRow + rowSlot * rowSpanPerChart;

    const startColLetter = colSlot === 0 ? 'A' : 'I';
    const endColLetter = colSlot === 0 ? 'H' : 'P';
    const titleRow = sheet3.getRow(titleRowNum);
    titleRow.height = 22;
    sheet3.mergeCells(`${startColLetter}${titleRowNum}:${endColLetter}${titleRowNum}`);

    const titleCell = titleRow.getCell(colSlot === 0 ? 1 : 9);
    titleCell.value = sanitizeExcelTextCell(
      img.subtitle ? `${img.title} — ${img.subtitle}` : img.title,
    );
    titleCell.font = { bold: true, size: 10.5, color: { argb: 'FF0F172A' } };
    titleCell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF1F5F9' },
    };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left' };

    const cleanBase64 = img.dataUrl.trim().replace(/^data:image\/\w+;base64,/i, '');
    const ext = img.dataUrl.trim().toLowerCase().startsWith('data:image/jpeg')
      ? 'jpeg'
      : 'png';

    const imageId = workbook.addImage({
      base64: cleanBase64,
      extension: ext,
    });

    sheet3.addImage(imageId, {
      tl: { col: colSlot === 0 ? 0 : 8, row: titleRowNum },
      ext: { width: imgWidthPx, height: imgHeightPx },
    });
  });

  const rawBuffer = await workbook.xlsx.writeBuffer();
  if (rawBuffer instanceof Uint8Array) {
    return new Uint8Array(rawBuffer.buffer, rawBuffer.byteOffset, rawBuffer.byteLength);
  }
  return new Uint8Array(rawBuffer);
}

