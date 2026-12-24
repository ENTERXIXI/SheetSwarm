/**
 * L1 Lazy-Loaded XLSX Reader (Pure TypeScript, zero DOM/Window/Canvas/node:*).
 * ExcelJS is strictly loaded on-demand via dynamic `await import('exceljs')`
 * so the initial Web bundle stays lean.
 */

import { buildTableFromMatrix, type MatrixBuildOutput } from './adapter';
import type { IngestWarning } from './types';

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

/**
 * Lazily load ExcelJS and parse an `.xlsx` ArrayBuffer into a unified cleaned DataTable.
 */
export async function parseXlsxBuffer(
  buffer: ArrayBuffer,
  sourceName: string,
): Promise<MatrixBuildOutput> {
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
