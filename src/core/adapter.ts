/**
 * L1 Universal Text & Dirty Data Cleaning Engine (Pure TypeScript, zero DOM/Window/Canvas/node:*).
 * Handles UTF-8 / GB18030 decoding, RFC 4180 CSV/TSV/semicolon parsing,
 * bill preamble header skipping, trailing summary row stripping, column type inference,
 * deterministic value cleaning, and CleanAuditEntry provenance tracking.
 */

import type {
  CellValue,
  CleanAuditEntry,
  CleanAuditRule,
  ColumnMeta,
  ColumnType,
  DataTable,
  IngestWarning,
} from './types';

export interface DecodedTextBuffer {
  text: string;
  encoding: 'utf-8' | 'gb18030';
}

export interface MatrixBuildOutput {
  table: DataTable;
  warnings: IngestWarning[];
  skippedHeaderRows: number;
}

export interface DelimitedParseOutput extends MatrixBuildOutput {
  detectedEncoding: 'utf-8' | 'gb18030';
}

const MAX_CELL_AUDIT_LOGS = 5000;
const TYPE_SAMPLE_LIMIT = 500;

const SUMMARY_KEYWORD_RE =
  /^(合计|总计|小计|汇总|总汇总|共计|合计金额|总计金额|total|subtotal|grand\s*total|sum)(\s*[:：(（].*)?$/i;

const CURRENCY_HEADER_RE =
  /(金额|单价|价格|费用|收入|支出|成本|毛利|利润|净利|盈利|亏损|销售额|营业额|成交额|流水|实付|收款|付款|预算|客单价|gmv|revenue|sales|amount|price|cost|profit|budget|rmb|cny|usd|元|¥|￥|\$)/i;

const PERCENT_HEADER_RE =
  /(率|占比|比例|增幅|增速|同比|环比|偏离|转化|折扣|percent|pct|ratio|rate|yoy|mom|%|％)/i;

const SEPARATOR_CELL_RE = /^[-=_*—–~·•+#/|\\]{3,}$/;
const SEPARATOR_BANNER_RE = /^[-=_*—–~·]{3,}.*[-=_*—–~·]{3,}$/;

const NULL_TOKENS = new Set(['', '-', '--', '—', '——', 'n/a', 'na', 'null', 'none', '无', '/']);

function roundClean(value: number): number {
  return Math.round((value + Number.EPSILON) * 1e6) / 1e6;
}

function normalizeFullWidth(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 0x3000 || code === 0x00a0) {
      out += ' ';
    } else if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0);
    } else if (code === 0xffe5) {
      out += '¥';
    } else {
      out += input[i];
    }
  }
  return out;
}

function trimSpaces(str: string): string {
  return str.replace(/^[\s\u3000\u00a0\ufeff]+|[\s\u3000\u00a0\ufeff]+$/g, '');
}

function isCellEmpty(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (typeof value === 'string') {
    return trimSpaces(value).length === 0;
  }
  return false;
}

function isSeparatorCell(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const s = trimSpaces(normalizeFullWidth(value));
  if (s.length === 0) {
    return false;
  }
  return SEPARATOR_CELL_RE.test(s) || SEPARATOR_BANNER_RE.test(s);
}

function isSeparatorRow(row: unknown[]): boolean {
  const nonEmpty = row.filter((cell) => !isCellEmpty(cell));
  if (nonEmpty.length === 0) {
    return false;
  }
  if (nonEmpty.length === 1 && isSeparatorCell(nonEmpty[0])) {
    return true;
  }
  return nonEmpty.every((cell) => isSeparatorCell(cell));
}

function formatRowPreview(row: unknown[]): string {
  const parts = row
    .filter((cell) => !isCellEmpty(cell))
    .map((cell) => trimSpaces(String(cell)))
    .slice(0, 4);
  if (parts.length === 0) {
    return '(空行)';
  }
  const joined = parts.join(' | ');
  return joined.length > 80 ? `${joined.slice(0, 77)}...` : joined;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30;
  }
  return 31;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

interface ParsedCurrency {
  value: number;
  hasCurrencyMarker: boolean;
  hadDirtyFormat: boolean;
}

function parseCurrencyCandidate(raw: unknown): ParsedCurrency | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw)
      ? { value: roundClean(raw), hasCurrencyMarker: false, hadDirtyFormat: false }
      : null;
  }
  if (typeof raw !== 'string') {
    return null;
  }

  const trimmed = trimSpaces(raw);
  if (!trimmed || NULL_TOKENS.has(trimmed.toLowerCase())) {
    return null;
  }

  const normalized = normalizeFullWidth(trimmed);
  let work = normalized;
  let negative = false;
  let hasCurrencyMarker = false;
  let hadDirtyFormat = raw !== trimmed || normalized !== trimmed;

  // Accounting parentheses: (¥1,234.50) or (1,234.50)
  if (work.startsWith('(') && work.endsWith(')')) {
    negative = true;
    hadDirtyFormat = true;
    work = work.slice(1, -1).trim();
  }

  // Leading sign before currency symbol: -¥1,200 or +¥500
  if (work.startsWith('-')) {
    negative = !negative;
    work = work.slice(1).trim();
  } else if (work.startsWith('+')) {
    hadDirtyFormat = true;
    work = work.slice(1).trim();
  }

  // Strip leading currency prefix
  const prefixMatch = work.match(/^(?:RMB|CNY|USD|HKD|EUR|GBP|¥|\$|€|£)\s*/i);
  if (prefixMatch) {
    hasCurrencyMarker = true;
    hadDirtyFormat = true;
    work = work.slice(prefixMatch[0].length).trim();
  }

  // Sign after currency symbol: ¥-1,200
  if (work.startsWith('-')) {
    negative = !negative;
    hadDirtyFormat = true;
    work = work.slice(1).trim();
  } else if (work.startsWith('+')) {
    hadDirtyFormat = true;
    work = work.slice(1).trim();
  }

  // Strip trailing currency suffix (元 / RMB / CNY / USD)
  const suffixMatch = work.match(/\s*(?:人民币元|元|RMB|CNY|USD|HKD)$/i);
  if (suffixMatch) {
    hasCurrencyMarker = true;
    hadDirtyFormat = true;
    work = work.slice(0, work.length - suffixMatch[0].length).trim();
  }

  if (!work) {
    return null;
  }

  // Guard against leading-zero IDs or ultra-long bare digit strings without currency marker
  if (!hasCurrencyMarker && !work.includes('.') && !work.includes(',')) {
    if (/^0\d+$/.test(work) || /^\d{15,}$/.test(work)) {
      return null;
    }
  }

  if (work.includes(',')) {
    // Allow standard comma grouping (e.g. 1,234 or 1,234,567.89)
    if (!/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(work)) {
      return null;
    }
    hadDirtyFormat = true;
    work = work.replace(/,/g, '');
  } else if (!/^\d+(?:\.\d+)?$/.test(work)) {
    return null;
  }

  const num = Number(work);
  if (!Number.isFinite(num)) {
    return null;
  }

  const finalVal = negative ? -num : num;
  return {
    value: roundClean(finalVal === 0 ? 0 : finalVal),
    hasCurrencyMarker,
    hadDirtyFormat,
  };
}

interface ParsedPercent {
  value: number;
  hasPercentSign: boolean;
  hadDirtyFormat: boolean;
}

function parsePercentCandidate(raw: unknown): ParsedPercent | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw)
      ? { value: roundClean(raw), hasPercentSign: false, hadDirtyFormat: false }
      : null;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = trimSpaces(raw);
  if (!trimmed || NULL_TOKENS.has(trimmed.toLowerCase())) {
    return null;
  }
  const normalized = normalizeFullWidth(trimmed);
  let work = normalized;
  let negative = false;

  if (work.startsWith('(') && work.endsWith(')')) {
    negative = true;
    work = work.slice(1, -1).trim();
  }

  if (!work.endsWith('%')) {
    return null;
  }

  work = work.slice(0, -1).trim();
  if (work.startsWith('-')) {
    negative = !negative;
    work = work.slice(1).trim();
  } else if (work.startsWith('+')) {
    work = work.slice(1).trim();
  }

  work = work.replace(/,/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(work)) {
    return null;
  }

  const num = Number(work);
  if (!Number.isFinite(num)) {
    return null;
  }
  const ratio = (negative ? -num : num) / 100;
  return {
    value: roundClean(ratio === 0 ? 0 : ratio),
    hasPercentSign: true,
    hadDirtyFormat: true,
  };
}

interface ParsedDate {
  value: string;
  hadDirtyFormat: boolean;
}

function parseDateCandidate(raw: unknown): ParsedDate | null {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      return null;
    }
    const y = raw.getUTCFullYear();
    const m = raw.getUTCMonth() + 1;
    const d = raw.getUTCDate();
    if (y < 1900 || y > 2100) {
      return null;
    }
    return {
      value: `${y}-${pad2(m)}-${pad2(d)}`,
      hadDirtyFormat: true,
    };
  }

  if (typeof raw !== 'string') {
    return null;
  }

  const trimmed = trimSpaces(raw);
  if (!trimmed || NULL_TOKENS.has(trimmed.toLowerCase())) {
    return null;
  }
  const normalized = normalizeFullWidth(trimmed);

  // Full date: YYYY-MM-DD / YYYY/M/D / YYYY.M.D (with optional HH:mm(:ss))
  const sepMatch = normalized.match(
    /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?Z?)?$/,
  );
  if (sepMatch) {
    const year = Number(sepMatch[1]);
    const sep = sepMatch[2];
    const month = Number(sepMatch[3]);
    const day = Number(sepMatch[4]);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)) {
      const iso = `${year}-${pad2(month)}-${pad2(day)}`;
      const alreadyClean = raw === iso && sep === '-';
      return { value: iso, hadDirtyFormat: !alreadyClean };
    }
    return null;
  }

  // Chinese date: YYYY年M月D日 (with optional time)
  const cnDayMatch = normalized.match(
    /^(\d{4})年(\d{1,2})月(\d{1,2})日?(?:[\s]+\d{1,2}:\d{1,2}(?::\d{1,2})?)?$/,
  );
  if (cnDayMatch) {
    const year = Number(cnDayMatch[1]);
    const month = Number(cnDayMatch[2]);
    const day = Number(cnDayMatch[3]);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)) {
      return {
        value: `${year}-${pad2(month)}-${pad2(day)}`,
        hadDirtyFormat: true,
      };
    }
    return null;
  }

  // Year-Month: YYYY-M / YYYY/M / YYYY.M
  const ymMatch = normalized.match(/^(\d{4})([-/.])(\d{1,2})$/);
  if (ymMatch) {
    const year = Number(ymMatch[1]);
    const sep = ymMatch[2];
    const month = Number(ymMatch[3]);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      const iso = `${year}-${pad2(month)}`;
      return { value: iso, hadDirtyFormat: !(raw === iso && sep === '-') };
    }
    return null;
  }

  // Chinese Year-Month: YYYY年M月
  const cnYmMatch = normalized.match(/^(\d{4})年(\d{1,2})月$/);
  if (cnYmMatch) {
    const year = Number(cnYmMatch[1]);
    const month = Number(cnYmMatch[2]);
    if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12) {
      return { value: `${year}-${pad2(month)}`, hadDirtyFormat: true };
    }
    return null;
  }

  return null;
}

interface ParsedNumber {
  value: number;
  hadDirtyFormat: boolean;
}

function parseNumberCandidate(raw: unknown): ParsedNumber | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw)
      ? { value: roundClean(raw), hadDirtyFormat: false }
      : null;
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = trimSpaces(raw);
  if (!trimmed || NULL_TOKENS.has(trimmed.toLowerCase())) {
    return null;
  }
  const normalized = normalizeFullWidth(trimmed);
  let work = normalized;
  let negative = false;
  let hadDirtyFormat = raw !== trimmed || normalized !== trimmed;

  if (work.startsWith('(') && work.endsWith(')')) {
    negative = true;
    hadDirtyFormat = true;
    work = work.slice(1, -1).trim();
  }

  if (work.startsWith('-')) {
    negative = !negative;
    work = work.slice(1).trim();
  } else if (work.startsWith('+')) {
    hadDirtyFormat = true;
    work = work.slice(1).trim();
  }

  if (!work) {
    return null;
  }

  // Avoid turning leading-zero codes (00123) or 15+ digit IDs into lossy numbers
  if (!work.includes('.') && !work.includes(',')) {
    if (/^0\d+$/.test(work) || /^\d{15,}$/.test(work)) {
      return null;
    }
  }

  if (work.includes(',')) {
    if (!/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(work)) {
      return null;
    }
    hadDirtyFormat = true;
    work = work.replace(/,/g, '');
  } else if (!/^\d+(?:\.\d+)?$/.test(work)) {
    return null;
  }

  const num = Number(work);
  if (!Number.isFinite(num)) {
    return null;
  }
  const finalVal = negative ? -num : num;
  return {
    value: roundClean(finalVal === 0 ? 0 : finalVal),
    hadDirtyFormat,
  };
}

/**
 * Decode raw file bytes with automatic UTF-8 BOM stripping and GB18030 fallback.
 */
export function decodeTextBuffer(bytes: Uint8Array): DecodedTextBuffer {
  if (bytes.byteLength === 0) {
    return { text: '', encoding: 'utf-8' };
  }

  const hasUtf8Bom =
    bytes.byteLength >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf;

  const payload = hasUtf8Bom ? bytes.subarray(3) : bytes;

  try {
    const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
    const decoded = utf8Decoder.decode(payload).replace(/^\ufeff/, '');
    return { text: decoded, encoding: 'utf-8' };
  } catch {
    const gbDecoder = new TextDecoder('gb18030');
    const decoded = gbDecoder.decode(bytes).replace(/^\ufeff/, '');
    return { text: decoded, encoding: 'gb18030' };
  }
}

function detectDelimiter(text: string): ',' | '\t' | ';' {
  const candidates: Array<',' | '\t' | ';'> = [',', '\t', ';'];
  const countsByDelim: Record<',' | '\t' | ';', number[]> = {
    ',': [],
    '\t': [],
    ';': [],
  };

  let inQuotes = false;
  let lineCounts = { ',': 0, '\t': 0, ';': 0 };
  let lineHasContent = false;
  let sampledLines = 0;
  const maxSampleLines = 40;

  for (let i = 0; i < text.length && sampledLines < maxSampleLines; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      lineHasContent = true;
      continue;
    }

    if (!inQuotes && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && text[i + 1] === '\n') {
        i++;
      }
      if (lineHasContent) {
        countsByDelim[','].push(lineCounts[',']);
        countsByDelim['\t'].push(lineCounts['\t']);
        countsByDelim[';'].push(lineCounts[';']);
        sampledLines++;
      }
      lineCounts = { ',': 0, '\t': 0, ';': 0 };
      lineHasContent = false;
      continue;
    }

    if (!inQuotes && (ch === ',' || ch === '\t' || ch === ';')) {
      lineCounts[ch]++;
      lineHasContent = true;
    } else if (ch !== ' ' && ch !== '\ufeff') {
      lineHasContent = true;
    }
  }

  if (lineHasContent && sampledLines < maxSampleLines) {
    countsByDelim[','].push(lineCounts[',']);
    countsByDelim['\t'].push(lineCounts['\t']);
    countsByDelim[';'].push(lineCounts[';']);
  }

  let bestDelimiter: ',' | '\t' | ';' = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const nonZero = countsByDelim[delim].filter((c) => c > 0);
    if (nonZero.length === 0) {
      continue;
    }

    const freq = new Map<number, number>();
    let modeCount = 0;
    let modeFreq = 0;
    for (const c of nonZero) {
      const next = (freq.get(c) ?? 0) + 1;
      freq.set(c, next);
      if (next > modeFreq || (next === modeFreq && c > modeCount)) {
        modeFreq = next;
        modeCount = c;
      }
    }

    const consistencyRatio = modeFreq / nonZero.length;
    // Tabs get a small tie-break bonus so TSV with thousands-comma numbers resolves cleanly to \t
    const tabTieBonus = delim === '\t' ? 1.5 : delim === ',' ? 0.5 : 0;
    const score =
      modeFreq * 12 +
      nonZero.length * 2 +
      consistencyRatio * 10 +
      Math.min(modeCount, 20) +
      tabTieBonus;

    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delim;
    }
  }

  return bestDelimiter;
}

/**
 * Pure native RFC 4180 parser with automatic delimiter detection (comma / tab / semicolon),
 * supporting quoted fields, embedded newlines, and escaped double quotes ("").
 */
export function parseDelimitedText(text: string): string[][] {
  const cleaned = text.replace(/^\ufeff/, '');
  if (trimSpaces(cleaned).length === 0) {
    return [];
  }

  const delimiter = detectDelimiter(cleaned);
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let field = '';
  let inQuotes = false;
  let atFieldStart = true;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];

    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else if (ch === '\r') {
        if (cleaned[i + 1] === '\n') {
          i++;
        }
        field += '\n';
      } else {
        field += ch;
      }
      continue;
    }

    if (atFieldStart && ch === '"') {
      inQuotes = true;
      atFieldStart = false;
      continue;
    }

    if (ch === delimiter) {
      currentRow.push(field);
      field = '';
      atFieldStart = true;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && cleaned[i + 1] === '\n') {
        i++;
      }
      currentRow.push(field);
      rows.push(currentRow);
      currentRow = [];
      field = '';
      atFieldStart = true;
      continue;
    }

    field += ch;
    atFieldStart = false;
  }

  // Push trailing row if there's any content or explicit trailing delimiter
  if (field.length > 0 || currentRow.length > 0) {
    currentRow.push(field);
    rows.push(currentRow);
  }

  // Strip trailing completely empty rows caused by final EOF newlines
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c === '')) {
    rows.pop();
  }

  return rows;
}

function isHeaderLikeCell(value: unknown): boolean {
  if (typeof value !== 'string') {
    return false;
  }
  const s = trimSpaces(value);
  if (!s || s.length > 60) {
    return false;
  }
  if (isSeparatorCell(s)) {
    return false;
  }
  if (parseDateCandidate(s) !== null) {
    return false;
  }
  if (parsePercentCandidate(s) !== null) {
    return false;
  }
  if (parseCurrencyCandidate(s) !== null) {
    return false;
  }
  return true;
}

function detectHeaderRowIndex(matrix: unknown[][]): number {
  const scanLimit = Math.min(matrix.length, 40);
  const widthFreq = new Map<number, number>();
  let maxRowWidth = 0;

  for (let i = 0; i < scanLimit; i++) {
    const row = matrix[i];
    if (!Array.isArray(row) || isSeparatorRow(row)) {
      continue;
    }
    const nonEmpty = row.filter((c) => !isCellEmpty(c));
    const uniqueNonEmpty = new Set(nonEmpty.map((c) => trimSpaces(String(c)))).size;
    // Ignore horizontally merged title banners where all cells hold one repeated title
    if (nonEmpty.length >= 2 && uniqueNonEmpty <= 1) {
      continue;
    }
    const nonEmptyCount = nonEmpty.length;
    if (nonEmptyCount >= 2) {
      widthFreq.set(nonEmptyCount, (widthFreq.get(nonEmptyCount) ?? 0) + 1);
    }
    if (nonEmptyCount > maxRowWidth) {
      maxRowWidth = nonEmptyCount;
    }
  }

  // Determine the dominant tabular width from rows appearing >= 2 times
  let targetWidth = maxRowWidth;
  let bestFreq = 0;
  for (const [w, freq] of widthFreq.entries()) {
    if (freq > bestFreq || (freq === bestFreq && w > targetWidth)) {
      bestFreq = freq;
      targetWidth = w;
    }
  }
  if (targetWidth === 0) {
    targetWidth = 1;
  }

  const minHeaderCols = targetWidth >= 2 ? Math.max(2, Math.ceil(targetWidth * 0.6)) : 1;

  const candidateLimit = Math.min(matrix.length - 1, 30);
  for (let i = 0; i < candidateLimit; i++) {
    const row = matrix[i];
    if (!Array.isArray(row) || isSeparatorRow(row)) {
      continue;
    }
    const nonEmpty = row.filter((c) => !isCellEmpty(c));
    if (nonEmpty.length < minHeaderCols) {
      continue;
    }

    const uniqueNonEmpty = new Set(nonEmpty.map((c) => trimSpaces(String(c)))).size;
    if (nonEmpty.length >= 2 && uniqueNonEmpty <= 1) {
      continue;
    }

    // Reject 2-cell metadata key-value rows like "导出时间：, 2026-06-30" when wider rows exist
    if (nonEmpty.length === 2 && targetWidth > 2) {
      continue;
    }
    if (
      nonEmpty.length === 2 &&
      typeof nonEmpty[0] === 'string' &&
      /[:：]$/.test(trimSpaces(nonEmpty[0]))
    ) {
      continue;
    }

    const headerLikeCount = nonEmpty.filter((c) => isHeaderLikeCell(c)).length;
    if (headerLikeCount / nonEmpty.length >= 0.6) {
      // Verify at least one non-empty, non-separator data row exists after this row
      let hasFollowingData = false;
      for (let j = i + 1; j < matrix.length; j++) {
        const nextRow = matrix[j];
        if (Array.isArray(nextRow) && !isSeparatorRow(nextRow) && nextRow.some((c) => !isCellEmpty(c))) {
          hasFollowingData = true;
          break;
        }
      }
      if (hasFollowingData) {
        return i;
      }
    }
  }

  // Fallback: first non-empty non-separator row meeting minimum width
  for (let i = 0; i < matrix.length; i++) {
    const row = matrix[i];
    if (!Array.isArray(row) || isSeparatorRow(row)) {
      continue;
    }
    const nonEmpty = row.filter((c) => !isCellEmpty(c));
    const uniqueNonEmpty = new Set(nonEmpty.map((c) => trimSpaces(String(c)))).size;
    if (nonEmpty.length >= 2 && uniqueNonEmpty <= 1) {
      continue;
    }
    if (nonEmpty.length >= Math.min(minHeaderCols, maxRowWidth || 1)) {
      return i;
    }
  }

  return 0;
}

function isSummaryRow(row: unknown[]): { matched: boolean; label: string } {
  const nonEmptyTexts: string[] = [];
  for (const cell of row) {
    if (!isCellEmpty(cell)) {
      nonEmptyTexts.push(trimSpaces(String(cell)));
      if (nonEmptyTexts.length >= 2) {
        break;
      }
    }
  }

  for (const text of nonEmptyTexts) {
    const normalized = normalizeFullWidth(text);
    if (SUMMARY_KEYWORD_RE.test(normalized)) {
      return { matched: true, label: text };
    }
  }
  return { matched: false, label: '' };
}

function inferColumnType(samples: unknown[], headerLabel: string): ColumnType {
  const nonEmpty = samples.filter((v) => {
    if (isCellEmpty(v)) return false;
    if (typeof v === 'string' && NULL_TOKENS.has(trimSpaces(v).toLowerCase())) {
      return false;
    }
    return true;
  });

  if (nonEmpty.length === 0) {
    return 'string';
  }

  let percentHits = 0;
  let explicitPercentSign = 0;
  let implicitRatioHits = 0;
  let currencyHits = 0;
  let explicitCurrencyMarker = 0;
  let dateHits = 0;
  let numberHits = 0;
  let booleanHits = 0;

  for (const raw of nonEmpty) {
    const pct = parsePercentCandidate(raw);
    const num = parseNumberCandidate(raw);

    if (pct !== null) {
      percentHits++;
      if (pct.hasPercentSign) {
        explicitPercentSign++;
      } else if (Math.abs(pct.value) <= 2) {
        implicitRatioHits++;
      }
    } else if (num !== null && Math.abs(num.value) <= 2) {
      implicitRatioHits++;
    }

    const cur = parseCurrencyCandidate(raw);
    if (cur !== null) {
      currencyHits++;
      if (cur.hasCurrencyMarker) {
        explicitCurrencyMarker++;
      }
    }

    if (parseDateCandidate(raw) !== null) {
      dateHits++;
    }

    if (num !== null) {
      numberHits++;
    }

    if (
      typeof raw === 'boolean' ||
      (typeof raw === 'string' && /^(true|false|是|否)$/i.test(trimSpaces(raw)))
    ) {
      booleanHits++;
    }
  }

  const total = nonEmpty.length;
  const threshold = 0.7;

  // 1. Percent: explicit % signs, or percent header with >= 80% plain numeric samples satisfying |v| <= 2
  const hasExplicitPercent =
    percentHits / total >= threshold && explicitPercentSign / total >= 0.3;
  const hasImplicitDecimalPercent =
    PERCENT_HEADER_RE.test(headerLabel) &&
    explicitCurrencyMarker === 0 &&
    (explicitPercentSign + numberHits) / total >= threshold &&
    (explicitPercentSign + implicitRatioHits) / total >= 0.8;

  if (hasExplicitPercent || hasImplicitDecimalPercent) {
    return 'percent';
  }

  // 2. Date
  if (dateHits / total >= threshold) {
    return 'date';
  }

  // 3. Currency: numeric + explicit currency markers OR currency header
  if (
    currencyHits / total >= threshold &&
    (explicitCurrencyMarker / total >= 0.15 || CURRENCY_HEADER_RE.test(headerLabel))
  ) {
    return 'currency';
  }

  // 4. Plain number
  if (numberHits / total >= threshold) {
    return 'number';
  }

  // 5. Boolean
  if (booleanHits / total >= 0.85) {
    return 'boolean';
  }

  return 'string';
}

function cleanCellValue(
  raw: unknown,
  colType: ColumnType,
): { value: CellValue; rule?: CleanAuditRule; note?: string } {
  if (raw === null || raw === undefined) {
    return { value: null };
  }

  if (typeof raw === 'string') {
    const trimmed = trimSpaces(raw);
    if (trimmed.length === 0 || NULL_TOKENS.has(trimmed.toLowerCase())) {
      return { value: null };
    }
  }

  switch (colType) {
    case 'currency': {
      const parsed = parseCurrencyCandidate(raw);
      if (parsed) {
        if (parsed.hadDirtyFormat) {
          const isOnlySpace =
            typeof raw === 'string' &&
            !parsed.hasCurrencyMarker &&
            raw.trim() === String(parsed.value);
          return {
            value: parsed.value,
            rule: isOnlySpace ? 'trim_whitespace' : 'currency_strip',
            note: isOnlySpace
              ? '清理金额首尾空白字符'
              : '清洗币种符号、千分位或括号负号为标准数值',
          };
        }
        return { value: parsed.value };
      }
      return { value: null };
    }

    case 'percent': {
      const parsed = parsePercentCandidate(raw);
      if (parsed) {
        if (parsed.hasPercentSign) {
          return {
            value: parsed.value,
            rule: 'percent_normalize',
            note: '百分比文本转换为确定性小数比率',
          };
        }
        if (parsed.hadDirtyFormat) {
          return {
            value: parsed.value,
            rule: 'trim_whitespace',
            note: '清理比率首尾空白字符',
          };
        }
        return { value: parsed.value };
      }
      const fallbackNum = parseNumberCandidate(raw);
      if (fallbackNum) {
        return {
          value: fallbackNum.value,
          rule: fallbackNum.hadDirtyFormat ? 'trim_whitespace' : undefined,
        };
      }
      return { value: null };
    }

    case 'date': {
      const parsed = parseDateCandidate(raw);
      if (parsed) {
        if (parsed.hadDirtyFormat) {
          return {
            value: parsed.value,
            rule: 'date_normalize',
            note: '多格式日期标准化为 ISO 格式',
          };
        }
        return { value: parsed.value };
      }
      const str = trimSpaces(String(raw));
      return { value: str || null };
    }

    case 'number': {
      const parsed = parseNumberCandidate(raw);
      if (parsed) {
        if (parsed.hadDirtyFormat) {
          const hasCommaOrParen =
            typeof raw === 'string' && /[,，()（）+]/.test(raw);
          return {
            value: parsed.value,
            rule: hasCommaOrParen ? 'currency_strip' : 'trim_whitespace',
            note: hasCommaOrParen
              ? '清洗千分位或格式符号为标准数值'
              : '清理数值首尾空白字符',
          };
        }
        return { value: parsed.value };
      }
      return { value: null };
    }

    case 'boolean': {
      if (typeof raw === 'boolean') {
        return { value: raw };
      }
      const s = trimSpaces(String(raw)).toLowerCase();
      if (s === 'true' || s === '是') {
        return { value: true };
      }
      if (s === 'false' || s === '否') {
        return { value: false };
      }
      return { value: null };
    }

    default: {
      const str = String(raw);
      const trimmed = trimSpaces(str);
      if (!trimmed) {
        return { value: null };
      }
      if (trimmed !== str) {
        return {
          value: trimmed,
          rule: 'trim_whitespace',
          note: '移除文本单元格首尾不可见空白',
        };
      }
      return { value: trimmed };
    }
  }
}

/**
 * Convert an arbitrary 2D matrix into a cleaned, typed DataTable with audit logs and warnings.
 */
export function buildTableFromMatrix(
  matrix: unknown[][],
  sourceName: string,
): MatrixBuildOutput {
  if (!Array.isArray(matrix) || matrix.length === 0) {
    throw new Error('表格为空，未读取到任何内容，请检查文件后重试。');
  }

  const warnings: IngestWarning[] = [];
  const auditLogs: CleanAuditEntry[] = [];

  const headerRowIndex = detectHeaderRowIndex(matrix);
  const skippedHeaderRows = headerRowIndex;

  if (skippedHeaderRows > 0) {
    for (let i = 0; i < headerRowIndex; i++) {
      const skippedRow = Array.isArray(matrix[i]) ? matrix[i] : [];
      auditLogs.push({
        rowIndex: i,
        columnKey: '__header__',
        rawValue: formatRowPreview(skippedRow),
        cleanedValue: null,
        rule: 'header_skip',
        note: `跳过第 ${i + 1} 行表头前置说明/分隔行`,
      });
    }
    warnings.push({
      code: 'HEADER_ROWS_SKIPPED',
      message: `已自动跳过顶部 ${skippedHeaderRows} 行账单说明或分隔线，定位第 ${headerRowIndex + 1} 行为表头`,
    });
  }

  const rawHeaderRow = Array.isArray(matrix[headerRowIndex])
    ? matrix[headerRowIndex]
    : [];

  // Collect non-empty, non-separator data rows after header
  const rawDataRows: unknown[][] = [];
  for (let i = headerRowIndex + 1; i < matrix.length; i++) {
    const row = matrix[i];
    if (!Array.isArray(row) || isSeparatorRow(row)) {
      continue;
    }
    if (row.some((cell) => !isCellEmpty(cell))) {
      rawDataRows.push(row);
    }
  }

  // Strip trailing summary rows ("合计" / "总计" / "小计" / "Total") to avoid KPI double counting
  let strippedSummaryCount = 0;
  while (rawDataRows.length > 0) {
    const lastRow = rawDataRows[rawDataRows.length - 1];
    const check = isSummaryRow(lastRow);
    if (!check.matched) {
      break;
    }
    rawDataRows.pop();
    strippedSummaryCount++;
    warnings.push({
      code: 'SUMMARY_ROW_STRIPPED',
      message: `已自动剥离末尾汇总行「${check.label}」，避免 KPI 指标重复累加`,
    });
  }

  if (rawDataRows.length === 0) {
    throw new Error(
      strippedSummaryCount > 0
        ? '剥离汇总行后未检测到有效明细数据行，请检查表格内容。'
        : '表格为空或有效数据行数为 0，请确认包含至少 1 行表头与 1 行数据。',
    );
  }

  // Determine effective column indices (ignore completely empty columns)
  let maxColCount = rawHeaderRow.length;
  for (const row of rawDataRows) {
    if (row.length > maxColCount) {
      maxColCount = row.length;
    }
  }

  const activeColIndices: number[] = [];
  for (let c = 0; c < maxColCount; c++) {
    const hasHeader = !isCellEmpty(rawHeaderRow[c]);
    const hasData = rawDataRows.some((row) => !isCellEmpty(row[c]));
    if (hasHeader || hasData) {
      activeColIndices.push(c);
    }
  }

  if (activeColIndices.length === 0) {
    throw new Error('未检测到有效数据列，请检查表格内容。');
  }

  // Normalize, fill empty, and deduplicate column headers
  const usedLabels = new Set<string>();
  let emptyHeaderCount = 0;
  let dupHeaderCount = 0;

  const columnDrafts = activeColIndices.map((origIdx, colPos) => {
    const rawHeader = rawHeaderRow[origIdx];
    const baseText = isCellEmpty(rawHeader)
      ? ''
      : trimSpaces(String(rawHeader).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' '));

    let label = baseText;
    if (!label) {
      label = `列${colPos + 1}`;
      emptyHeaderCount++;
    }

    if (usedLabels.has(label)) {
      dupHeaderCount++;
      let suffix = 2;
      while (usedLabels.has(`${label}_${suffix}`)) {
        suffix++;
      }
      label = `${label}_${suffix}`;
    }
    usedLabels.add(label);

    return {
      key: `col_${colPos + 1}`,
      label,
      origIdx,
      colPos,
    };
  });

  if (emptyHeaderCount > 0) {
    warnings.push({
      code: 'EMPTY_HEADER_FILLED',
      message: `检测到 ${emptyHeaderCount} 个空表头列，已自动补齐默认列名`,
    });
  }
  if (dupHeaderCount > 0) {
    warnings.push({
      code: 'DUPLICATE_HEADER_RENAMED',
      message: `检测到 ${dupHeaderCount} 个重复列名，已自动追加编号去重`,
    });
  }

  // Infer column types by sampling up to TYPE_SAMPLE_LIMIT rows
  const sampleCount = Math.min(rawDataRows.length, TYPE_SAMPLE_LIMIT);
  const columns: ColumnMeta[] = columnDrafts.map((draft) => {
    const samples: unknown[] = [];
    for (let r = 0; r < sampleCount; r++) {
      samples.push(rawDataRows[r][draft.origIdx]);
    }
    const colType = inferColumnType(samples, draft.label);
    return {
      key: draft.key,
      label: draft.label,
      type: colType,
      originalIndex: draft.colPos,
    };
  });

  // Clean every cell deterministically and record CleanAuditEntry
  const rows: Record<string, CellValue>[] = [];
  const nullFlags = new Array<boolean>(columns.length).fill(false);
  let cellAuditCount = 0;

  for (let rowIndex = 0; rowIndex < rawDataRows.length; rowIndex++) {
    const rawRow = rawDataRows[rowIndex];
    const cleanRow: Record<string, CellValue> = {};

    for (let c = 0; c < columns.length; c++) {
      const col = columns[c];
      const origIdx = columnDrafts[c].origIdx;
      const rawCell = rawRow[origIdx];
      const { value, rule, note } = cleanCellValue(rawCell, col.type);
      cleanRow[col.key] = value;

      if (value === null) {
        nullFlags[c] = true;
      }

      if (rule && cellAuditCount < MAX_CELL_AUDIT_LOGS) {
        auditLogs.push({
          rowIndex,
          columnKey: col.key,
          rawValue: rawCell,
          cleanedValue: value,
          rule,
          note,
        });
        cellAuditCount++;
      }
    }

    rows.push(cleanRow);
  }

  columns.forEach((col, idx) => {
    if (nullFlags[idx]) {
      col.nullable = true;
    }
  });

  const table: DataTable = {
    sourceName: trimSpaces(sourceName) || '导入数据表',
    columns,
    rows,
    auditLogs,
  };

  return {
    table,
    warnings,
    skippedHeaderRows,
  };
}

/**
 * Convenience entry for raw CSV/TSV/semicolon bytes (supports UTF-8 BOM & GB18030 fallback).
 */
export function parseDelimitedBytes(
  bytes: Uint8Array,
  sourceName: string,
): DelimitedParseOutput {
  const { text, encoding } = decodeTextBuffer(bytes);
  const matrix = parseDelimitedText(text);
  const built = buildTableFromMatrix(matrix, sourceName);

  const warnings = [...built.warnings];
  if (encoding === 'gb18030') {
    warnings.unshift({
      code: 'ENCODING_GB18030',
      message: '已自动识别 GB18030 / GBK 中文编码并完成无乱码转码',
    });
  }

  return {
    ...built,
    warnings,
    detectedEncoding: encoding,
  };
}

/**
 * Convenience entry for clipboard pasted TSV/CSV text.
 */
export function parsePastedText(
  text: string,
  sourceName = '剪贴板数据.tsv',
): DelimitedParseOutput {
  const matrix = parseDelimitedText(text);
  const built = buildTableFromMatrix(matrix, sourceName);
  return {
    ...built,
    detectedEncoding: 'utf-8',
  };
}
