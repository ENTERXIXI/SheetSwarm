/**
 * Shared L1 + L2 ingestion pipeline executed inside the Web Worker
 * or via main-thread async fallback in singlefile / worker-less environments.
 */

import { parseDelimitedBytes, parsePastedText } from '../core/adapter';
import { buildDashboardFromTable } from '../core/profiler';
import type { ComputeWorkerRequest, IngestResult } from '../core/types';
import { parseXlsxBuffer } from '../core/xlsx-io';

export async function executeIngestRequest(
  request: ComputeWorkerRequest,
): Promise<IngestResult> {
  if (request.type === 'csv-bytes') {
    const parsed = parseDelimitedBytes(
      new Uint8Array(request.buffer),
      request.sourceName,
    );
    const dashboard = buildDashboardFromTable(parsed.table);
    const warnings = [...parsed.warnings];
    if (dashboard.degradedTwoColumnMode) {
      warnings.push({
        code: 'TWO_COLUMN_FALLBACK',
        message: '当前表格为极简 2 列/单维度结构，已自动收敛为适配看板布局',
      });
    }
    return {
      table: parsed.table,
      dashboard,
      warnings,
      detectedEncoding: parsed.detectedEncoding,
      skippedHeaderRows: parsed.skippedHeaderRows,
    };
  }

  if (request.type === 'xlsx-bytes') {
    const parsed = await parseXlsxBuffer(request.buffer, request.sourceName);
    const dashboard = buildDashboardFromTable(parsed.table);
    const warnings = [...parsed.warnings];
    if (dashboard.degradedTwoColumnMode) {
      warnings.push({
        code: 'TWO_COLUMN_FALLBACK',
        message: '当前表格为极简 2 列/单维度结构，已自动收敛为适配看板布局',
      });
    }
    return {
      table: parsed.table,
      dashboard,
      warnings,
      skippedHeaderRows: parsed.skippedHeaderRows,
    };
  }

  const parsed = parsePastedText(request.text, request.sourceName);
  const dashboard = buildDashboardFromTable(parsed.table);
  const warnings = [...parsed.warnings];
  if (dashboard.degradedTwoColumnMode) {
    warnings.push({
      code: 'TWO_COLUMN_FALLBACK',
      message: '当前表格为极简 2 列/单维度结构，已自动收敛为适配看板布局',
    });
  }
  return {
    table: parsed.table,
    dashboard,
    warnings,
    detectedEncoding: parsed.detectedEncoding,
    skippedHeaderRows: parsed.skippedHeaderRows,
  };
}
