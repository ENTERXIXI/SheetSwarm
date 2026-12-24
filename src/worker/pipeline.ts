/**
 * Shared L1 + L2 ingestion pipeline executed inside the Web Worker
 * or via main-thread async fallback in singlefile / worker-less environments.
 */

import { parseDelimitedBytes, parsePastedText } from '../core/adapter';
import { buildDashboardFromTable } from '../core/profiler';
import type {
  BatchFileInput,
  BatchIngestFailedFile,
  BatchIngestOutput,
  BatchIngestSheetResult,
  ComputeWorkerRequest,
  DashboardSpec,
  IngestResult,
  IngestWarning,
} from '../core/types';
import { parseXlsxAllSheets, parseXlsxBuffer } from '../core/xlsx-io';

function appendTwoColumnWarning(
  warnings: IngestWarning[],
  dashboard: DashboardSpec,
): IngestWarning[] {
  const out = [...warnings];
  if (dashboard.degradedTwoColumnMode) {
    out.push({
      code: 'TWO_COLUMN_FALLBACK',
      message: '当前表格为极简 2 列/单维度结构，已自动收敛为适配看板布局',
    });
  }
  return out;
}

export type SingleIngestWorkerRequest = Exclude<
  ComputeWorkerRequest,
  { type: 'batch-inputs' }
>;

export async function executeIngestRequest(
  request: SingleIngestWorkerRequest,
): Promise<IngestResult> {
  if (request.type === 'csv-bytes') {
    const parsed = parseDelimitedBytes(
      new Uint8Array(request.buffer),
      request.sourceName,
    );
    const dashboard = buildDashboardFromTable(parsed.table);
    return {
      table: parsed.table,
      dashboard,
      warnings: appendTwoColumnWarning(parsed.warnings, dashboard),
      detectedEncoding: parsed.detectedEncoding,
      skippedHeaderRows: parsed.skippedHeaderRows,
    };
  }

  if (request.type === 'xlsx-bytes') {
    const parsed = await parseXlsxBuffer(request.buffer, request.sourceName);
    const dashboard = buildDashboardFromTable(parsed.table);
    return {
      table: parsed.table,
      dashboard,
      warnings: appendTwoColumnWarning(parsed.warnings, dashboard),
      skippedHeaderRows: parsed.skippedHeaderRows,
    };
  }

  const parsed = parsePastedText(request.text, request.sourceName);
  const dashboard = buildDashboardFromTable(parsed.table);
  return {
    table: parsed.table,
    dashboard,
    warnings: appendTwoColumnWarning(parsed.warnings, dashboard),
    detectedEncoding: parsed.detectedEncoding,
    skippedHeaderRows: parsed.skippedHeaderRows,
  };
}

/**
 * Atomically ingest a batch of CSV/TSV/TXT/XLSX files sequentially.
 * Multi-sheet `.xlsx` files expand all valid visible worksheets via `parseXlsxAllSheets()`.
 * Individual file failures are captured in `failedFiles` without aborting valid files.
 */
export async function executeBatchIngest(
  items: BatchFileInput[],
): Promise<BatchIngestOutput> {
  const sheets: BatchIngestSheetResult[] = [];
  const failedFiles: BatchIngestFailedFile[] = [];

  for (const item of items) {
    try {
      if (item.kind === 'csv-bytes') {
        const parsed = parseDelimitedBytes(
          new Uint8Array(item.buffer),
          item.sourceName,
        );
        const dashboard = buildDashboardFromTable(parsed.table);
        sheets.push({
          sourceFile: item.sourceName,
          table: parsed.table,
          dashboard,
          warnings: appendTwoColumnWarning(parsed.warnings, dashboard),
          detectedEncoding: parsed.detectedEncoding,
          skippedHeaderRows: parsed.skippedHeaderRows,
        });
      } else {
        const parsedSheets = await parseXlsxAllSheets(
          item.buffer,
          item.sourceName,
        );
        for (const s of parsedSheets) {
          const dashboard = buildDashboardFromTable(s.table);
          sheets.push({
            sourceFile: item.sourceName,
            sheetName: s.sheetName,
            table: s.table,
            dashboard,
            warnings: appendTwoColumnWarning(s.warnings, dashboard),
            skippedHeaderRows: s.skippedHeaderRows,
          });
        }
      }
    } catch (err) {
      failedFiles.push({
        sourceName: item.sourceName,
        error:
          err instanceof Error
            ? err.message
            : '文件解析失败，请检查表格格式后重试。',
      });
    }
  }

  return { sheets, failedFiles };
}
