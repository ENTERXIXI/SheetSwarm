/**
 * M5 Multi-Table Fusion Engine (Pure TypeScript, zero DOM/Window/Canvas/node:*).
 * Handles schema overlap detection, deterministic vertical append (union),
 * automatic join key recommendation, and cardinality-safe Left Join.
 */

import type {
  AutoFusionPlan,
  CellValue,
  CleanAuditEntry,
  ColumnMeta,
  ColumnType,
  DataTable,
  IngestWarning,
  JoinCandidate,
  TableAppendResult,
  TableJoinResult,
  WorkspaceTableItem,
} from './types';

const MAX_AUDIT_LOGS = 5000;
const JOIN_SAMPLE_LIMIT = 500;
const JOIN_KEY_HEADER_RE =
  /(^id$|_id$|编号|单号|编码|代码|订单|商品|客户|门店|渠道|部门|大区|省份|城市|账号|名称|日期|月份|sku|code|key|name|date|month)/i;

function normalizeHeaderName(label: string): string {
  return label.trim().toLowerCase();
}

function normalizeJoinKey(value: CellValue | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const s = String(value).trim().toLowerCase();
  return s.length > 0 ? s : null;
}

function stripFileExtension(name: string): string {
  return name.replace(/\.(csv|tsv|txt|xlsx)$/i, '').trim() || name.trim() || '右表';
}

function mergeColumnTypes(a: ColumnType, b: ColumnType): ColumnType {
  if (a === b) {
    return a;
  }
  if (a === 'unknown') {
    return b;
  }
  if (b === 'unknown') {
    return a;
  }
  if (
    (a === 'currency' && b === 'number') ||
    (a === 'number' && b === 'currency')
  ) {
    return 'currency';
  }
  return 'string';
}

function coerceCellForMergedType(
  value: CellValue | undefined,
  mergedType: ColumnType,
): CellValue {
  if (value === null || value === undefined) {
    return null;
  }
  if (mergedType === 'string' && typeof value !== 'string') {
    return String(value);
  }
  return value;
}

/**
 * Compute average pairwise schema overlap ratio (0..1) across multiple tables
 * based on normalized column labels (`trim().toLowerCase()`).
 */
export function computeSchemaOverlap(tables: DataTable[]): number {
  if (tables.length < 2) {
    return 0;
  }

  const labelSets = tables.map(
    (t) =>
      new Set(
        t.columns
          .map((c) => normalizeHeaderName(c.label))
          .filter((lbl) => lbl.length > 0),
      ),
  );

  let totalJaccard = 0;
  let pairCount = 0;

  for (let i = 0; i < labelSets.length; i++) {
    for (let j = i + 1; j < labelSets.length; j++) {
      const a = labelSets[i];
      const b = labelSets[j];
      if (a.size === 0 && b.size === 0) {
        pairCount++;
        continue;
      }
      let intersection = 0;
      for (const lbl of a) {
        if (b.has(lbl)) {
          intersection++;
        }
      }
      const union = a.size + b.size - intersection;
      totalJaccard += union > 0 ? intersection / union : 0;
      pairCount++;
    }
  }

  return pairCount > 0 ? totalJaccard / pairCount : 0;
}

/**
 * Vertically append (union) 2 or more workspace tables:
 * - Preserves first table column order and appends new columns from subsequent tables
 * - Safely merges column types (`currency` + `number` -> `currency`, mixed -> `string`)
 * - Pads missing columns with `null` and marks `nullable: true`
 * - Optionally prepends a `来源表` (or `来源表_合并`) column
 * - Remaps non-`header_skip` `auditLogs` by cumulative row offset & new column keys
 */
export function appendTables(
  items: WorkspaceTableItem[],
  options?: { mergedName?: string; addSourceColumn?: boolean },
): TableAppendResult {
  if (items.length < 2) {
    throw new Error('纵向追加合并至少需要选择 2 张数据表。');
  }

  const addSourceColumn = options?.addSourceColumn !== false;
  const warnings: IngestWarning[] = [];

  interface UnionColDraft {
    normLabel: string;
    label: string;
    type: ColumnType;
    fallbackType: ColumnType;
    nullable: boolean;
    sourceTableCount: number;
    typeCoerced: boolean;
    byItemIndex: Map<number, string>; // itemIndex -> oldCol.key
  }

  const unionDrafts: UnionColDraft[] = [];
  const draftByNorm = new Map<string, UnionColDraft>();

  items.forEach((item, itemIdx) => {
    for (const col of item.table.columns) {
      const norm = normalizeHeaderName(col.label) || col.key.toLowerCase();
      const isAllNullCol = item.table.rows.every(
        (r) =>
          r[col.key] === null ||
          r[col.key] === undefined ||
          r[col.key] === '',
      );
      const effectiveType: ColumnType = isAllNullCol ? 'unknown' : col.type;

      let draft = draftByNorm.get(norm);
      if (!draft) {
        draft = {
          normLabel: norm,
          label: col.label.trim() || col.key,
          type: effectiveType,
          fallbackType: col.type,
          nullable: Boolean(col.nullable) || isAllNullCol,
          sourceTableCount: 0,
          typeCoerced: false,
          byItemIndex: new Map<number, string>(),
        };
        draftByNorm.set(norm, draft);
        unionDrafts.push(draft);
      } else {
        const mergedType = mergeColumnTypes(draft.type, effectiveType);
        if (
          draft.type !== 'unknown' &&
          effectiveType !== 'unknown' &&
          draft.type !== effectiveType &&
          mergedType === 'string'
        ) {
          draft.typeCoerced = true;
        }
        draft.type = mergedType;
        if (col.nullable || isAllNullCol) {
          draft.nullable = true;
        }
      }
      if (!draft.byItemIndex.has(itemIdx)) {
        draft.byItemIndex.set(itemIdx, col.key);
        draft.sourceTableCount += 1;
      }
    }
  });

  if (unionDrafts.length === 0) {
    throw new Error('所选数据表均不包含有效列，无法执行纵向合并。');
  }

  let hasPartialColumns = false;
  let coercedCount = 0;
  for (const d of unionDrafts) {
    if (d.type === 'unknown') {
      d.type = d.fallbackType;
    }
    if (d.sourceTableCount < items.length) {
      d.nullable = true;
      hasPartialColumns = true;
    }
    if (d.typeCoerced) {
      coercedCount++;
    }
  }

  if (hasPartialColumns) {
    warnings.push({
      code: 'APPEND_SCHEMA_UNION',
      message: '部分列仅存在于个别子表中，已按列并集对齐并在缺失行补空值',
    });
  }
  if (coercedCount > 0) {
    warnings.push({
      code: 'APPEND_TYPE_COERCED',
      message: `检测到 ${coercedCount} 个跨表同名列类型不一致，已安全兼容为文本类型`,
    });
  }

  const columns: ColumnMeta[] = [];
  let sourceColKey: string | null = null;
  let nextColIdx = 0;

  if (addSourceColumn) {
    const existingNorms = new Set(unionDrafts.map((d) => d.normLabel));
    let sourceLabel = '来源表';
    if (existingNorms.has(normalizeHeaderName(sourceLabel))) {
      sourceLabel = '来源表_合并';
      let suffix = 2;
      while (existingNorms.has(normalizeHeaderName(sourceLabel))) {
        sourceLabel = `来源表_合并_${suffix}`;
        suffix++;
      }
    }
    sourceColKey = `col_${nextColIdx + 1}`;
    columns.push({
      key: sourceColKey,
      label: sourceLabel,
      type: 'string',
      originalIndex: nextColIdx,
    });
    nextColIdx++;
  }

  const draftNewKey = new Map<UnionColDraft, string>();
  for (const draft of unionDrafts) {
    const key = `col_${nextColIdx + 1}`;
    draftNewKey.set(draft, key);
    columns.push({
      key,
      label: draft.label,
      type: draft.type,
      originalIndex: nextColIdx,
      ...(draft.nullable ? { nullable: true } : {}),
    });
    nextColIdx++;
  }

  const colByKey = new Map<string, ColumnMeta>(columns.map((c) => [c.key, c]));

  const rows: Record<string, CellValue>[] = [];
  const auditLogs: CleanAuditEntry[] = [];
  let rowOffset = 0;

  items.forEach((item, itemIdx) => {
    const oldKeyToNewCol = new Map<string, ColumnMeta>();
    for (const draft of unionDrafts) {
      const oldKey = draft.byItemIndex.get(itemIdx);
      const newKey = draftNewKey.get(draft);
      if (oldKey && newKey) {
        const meta = colByKey.get(newKey);
        if (meta) {
          oldKeyToNewCol.set(oldKey, meta);
        }
      }
    }

    for (const srcRow of item.table.rows) {
      const mergedRow: Record<string, CellValue> = {};
      if (sourceColKey) {
        mergedRow[sourceColKey] = item.name;
      }

      for (const draft of unionDrafts) {
        const newKey = draftNewKey.get(draft)!;
        const oldKey = draft.byItemIndex.get(itemIdx);
        if (!oldKey) {
          mergedRow[newKey] = null;
          continue;
        }
        const coerced = coerceCellForMergedType(srcRow[oldKey], draft.type);
        mergedRow[newKey] = coerced;
        if (coerced === null) {
          const meta = colByKey.get(newKey);
          if (meta) {
            meta.nullable = true;
          }
        }
      }

      rows.push(mergedRow);
    }

    for (const log of item.table.auditLogs) {
      if (log.rule === 'header_skip') {
        continue;
      }
      if (auditLogs.length >= MAX_AUDIT_LOGS) {
        break;
      }
      const mappedCol = oldKeyToNewCol.get(log.columnKey);
      if (!mappedCol) {
        continue;
      }
      auditLogs.push({
        rowIndex: rowOffset + log.rowIndex,
        columnKey: mappedCol.key,
        rawValue: log.rawValue,
        cleanedValue: coerceCellForMergedType(log.cleanedValue, mappedCol.type),
        rule: log.rule,
        note: log.note,
      });
    }

    rowOffset += item.table.rows.length;
  });

  const mergedName =
    options?.mergedName?.trim() || `纵向合并_${items.length}表`;

  return {
    table: {
      sourceName: mergedName,
      columns,
      rows,
      auditLogs,
    },
    warnings,
    sourceCount: items.length,
    totalRows: rows.length,
  };
}

function isEligibleJoinColumn(col: ColumnMeta, rows: Record<string, CellValue>[]): {
  eligible: boolean;
  keySet: Set<string>;
} {
  if (
    col.type === 'currency' ||
    col.type === 'percent' ||
    col.type === 'boolean'
  ) {
    return { eligible: false, keySet: new Set() };
  }

  const keySet = new Set<string>();
  let hasFloat = false;
  for (const row of rows) {
    const raw = row[col.key];
    if (col.type === 'number' && typeof raw === 'number' && !Number.isInteger(raw)) {
      hasFloat = true;
      break;
    }
    const norm = normalizeJoinKey(raw);
    if (norm !== null) {
      keySet.add(norm);
    }
  }

  if (hasFloat || keySet.size === 0) {
    return { eligible: false, keySet: new Set() };
  }
  return { eligible: true, keySet };
}

/**
 * Scan left and right table columns (excluding empty / currency / percent / float columns),
 * sample up to 500 left rows, compute right-table hit rates and header-similarity bonuses,
 * and return top 5 JoinCandidate pairs.
 */
export function suggestJoinCandidates(
  left: DataTable,
  right: DataTable,
): JoinCandidate[] {
  if (left.rows.length === 0 || right.rows.length === 0) {
    return [];
  }

  const leftSample = left.rows.slice(0, JOIN_SAMPLE_LIMIT);
  const leftMeta = left.columns.map((col) => {
    const { eligible, keySet } = isEligibleJoinColumn(col, leftSample);
    const nonEmptySamples: string[] = [];
    if (eligible) {
      for (const row of leftSample) {
        const norm = normalizeJoinKey(row[col.key]);
        if (norm !== null) {
          nonEmptySamples.push(norm);
        }
      }
    }
    return { col, eligible, uniqueCount: keySet.size, nonEmptySamples };
  });

  const rightMeta = right.columns.map((col) => {
    const { eligible, keySet } = isEligibleJoinColumn(col, right.rows);
    return { col, eligible, keySet };
  });

  const candidates: JoinCandidate[] = [];

  for (const l of leftMeta) {
    if (!l.eligible || l.nonEmptySamples.length === 0) {
      continue;
    }
    for (const r of rightMeta) {
      if (!r.eligible || r.keySet.size === 0) {
        continue;
      }

      let matchedLeftRows = 0;
      for (const normVal of l.nonEmptySamples) {
        if (r.keySet.has(normVal)) {
          matchedLeftRows++;
        }
      }
      if (matchedLeftRows === 0) {
        continue;
      }

      const overlapRate = matchedLeftRows / l.nonEmptySamples.length;
      const lNorm = normalizeHeaderName(l.col.label);
      const rNorm = normalizeHeaderName(r.col.label);

      let labelBonus = 0;
      if (lNorm === rNorm) {
        labelBonus = 0.35;
      } else if (
        lNorm.length >= 2 &&
        rNorm.length >= 2 &&
        (lNorm.includes(rNorm) || rNorm.includes(lNorm))
      ) {
        labelBonus = 0.18;
      }

      const headerKeywordBonus =
        JOIN_KEY_HEADER_RE.test(l.col.label) && JOIN_KEY_HEADER_RE.test(r.col.label)
          ? 0.08
          : 0;

      const rightSelectivity = Math.min(
        r.keySet.size / Math.max(right.rows.length, 1),
        1,
      );
      const selectivityBonus = rightSelectivity * 0.12;

      const score =
        Math.round(
          (overlapRate * 0.65 + labelBonus + headerKeywordBonus + selectivityBonus) *
            10000,
        ) / 10000;

      candidates.push({
        leftKey: l.col.key,
        rightKey: r.col.key,
        leftLabel: l.col.label,
        rightLabel: r.col.label,
        overlapRate: Math.round(overlapRate * 10000) / 10000,
        matchedLeftRows,
        score,
      });
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.overlapRate !== a.overlapRate) return b.overlapRate - a.overlapRate;
    return b.matchedLeftRows - a.matchedLeftRows;
  });

  return candidates.slice(0, 5);
}

/**
 * Deterministic Left Join preserving exact left-table row count.
 * - Deduplicates right-table lookup keys (keeps first match, increments duplicateRightKeys & emits warning)
 * - Ignores null/empty keys so empty values never false-match
 * - Disambiguates colliding right column labels with `(${shortRightName})`
 * - Remaps left-table non-`header_skip` auditLogs
 */
export function joinTables(
  left: DataTable,
  right: DataTable,
  options: {
    leftKey: string;
    rightKey: string;
    rightColumnKeys?: string[];
    mergedName?: string;
  },
): TableJoinResult {
  const leftCol = left.columns.find((c) => c.key === options.leftKey);
  if (!leftCol) {
    throw new Error('未在左表中找到指定的关联键列。');
  }
  const rightCol = right.columns.find((c) => c.key === options.rightKey);
  if (!rightCol) {
    throw new Error('未在右表中找到指定的关联键列。');
  }

  const requestedKeys =
    options.rightColumnKeys && options.rightColumnKeys.length > 0
      ? new Set(options.rightColumnKeys)
      : null;

  const rightColsToAttach = right.columns.filter((col) => {
    if (requestedKeys) {
      return requestedKeys.has(col.key);
    }
    return col.key !== options.rightKey;
  });

  if (rightColsToAttach.length === 0) {
    throw new Error('右表无可附加的业务列（请至少保留 1 个非关联键列）。');
  }

  const warnings: IngestWarning[] = [];

  // Build right-table key index keeping FIRST match only to prevent metric inflation
  const rightIndex = new Map<string, Record<string, CellValue>>();
  let duplicateRightKeys = 0;

  for (const rRow of right.rows) {
    const norm = normalizeJoinKey(rRow[options.rightKey]);
    if (norm === null) {
      continue;
    }
    if (rightIndex.has(norm)) {
      duplicateRightKeys++;
      continue;
    }
    rightIndex.set(norm, rRow);
  }

  if (duplicateRightKeys > 0) {
    warnings.push({
      code: 'JOIN_DUPLICATE_RIGHT_KEYS',
      message: `右表存在重复关联键（共 ${duplicateRightKeys} 条），已取首条匹配防止金额翻倍`,
    });
  }

  // Construct output columns with deterministic keys & deduplicated labels
  const columns: ColumnMeta[] = [];
  const usedNormLabels = new Set<string>();
  const leftOldToNewKey = new Map<string, string>();
  let colIdx = 0;

  for (const lCol of left.columns) {
    const newKey = `col_${colIdx + 1}`;
    leftOldToNewKey.set(lCol.key, newKey);
    usedNormLabels.add(normalizeHeaderName(lCol.label));
    columns.push({
      key: newKey,
      label: lCol.label,
      type: lCol.type,
      originalIndex: colIdx,
      ...(lCol.nullable ? { nullable: true } : {}),
    });
    colIdx++;
  }

  const shortRightName = stripFileExtension(right.sourceName);
  const attachedCols: Array<{
    oldKey: string;
    newKey: string;
    meta: ColumnMeta;
  }> = [];

  for (const rCol of rightColsToAttach) {
    const newKey = `col_${colIdx + 1}`;
    let finalLabel = rCol.label;
    if (usedNormLabels.has(normalizeHeaderName(finalLabel))) {
      finalLabel = `${rCol.label}(${shortRightName})`;
      let suffix = 2;
      while (usedNormLabels.has(normalizeHeaderName(finalLabel))) {
        finalLabel = `${rCol.label}(${shortRightName}_${suffix})`;
        suffix++;
      }
    }
    usedNormLabels.add(normalizeHeaderName(finalLabel));

    const meta: ColumnMeta = {
      key: newKey,
      label: finalLabel,
      type: rCol.type,
      originalIndex: colIdx,
      ...(rCol.nullable ? { nullable: true } : {}),
    };
    columns.push(meta);
    attachedCols.push({ oldKey: rCol.key, newKey, meta });
    colIdx++;
  }

  let matchedRows = 0;
  let unmatchedRows = 0;
  const rows: Record<string, CellValue>[] = [];

  for (const lRow of left.rows) {
    const outRow: Record<string, CellValue> = {};
    for (const lCol of left.columns) {
      const newKey = leftOldToNewKey.get(lCol.key)!;
      outRow[newKey] = lRow[lCol.key] ?? null;
    }

    const norm = normalizeJoinKey(lRow[options.leftKey]);
    const rMatch = norm !== null ? rightIndex.get(norm) : undefined;
    if (rMatch) {
      matchedRows++;
      for (const att of attachedCols) {
        const val = rMatch[att.oldKey] ?? null;
        outRow[att.newKey] = val;
        if (val === null) {
          att.meta.nullable = true;
        }
      }
    } else {
      unmatchedRows++;
      for (const att of attachedCols) {
        outRow[att.newKey] = null;
        att.meta.nullable = true;
      }
    }

    rows.push(outRow);
  }

  const leftRows = left.rows.length;
  const matchRate =
    leftRows > 0 ? Math.round((matchedRows / leftRows) * 10000) / 10000 : 0;

  if (leftRows > 0 && matchedRows === 0) {
    warnings.push({
      code: 'JOIN_ZERO_MATCHES',
      message: '左表与右表在所选关联键上未匹配到任何行，请检查关联键列内容',
    });
  }

  // Remap left table audit logs
  const auditLogs: CleanAuditEntry[] = [];
  for (const log of left.auditLogs) {
    if (log.rule === 'header_skip') {
      continue;
    }
    if (auditLogs.length >= MAX_AUDIT_LOGS) {
      break;
    }
    const newColKey = leftOldToNewKey.get(log.columnKey);
    if (!newColKey) {
      continue;
    }
    auditLogs.push({
      ...log,
      columnKey: newColKey,
    });
  }

  const leftShort = stripFileExtension(left.sourceName);
  const mergedName =
    options.mergedName?.trim() || `${leftShort} × ${shortRightName}`;

  return {
    table: {
      sourceName: mergedName,
      columns,
      rows,
      auditLogs,
    },
    warnings,
    stats: {
      leftRows,
      matchedRows,
      unmatchedRows,
      matchRate,
      duplicateRightKeys,
    },
  };
}

const AUTO_APPEND_OVERLAP_THRESHOLD = 0.45;
const AUTO_JOIN_OVERLAP_THRESHOLD = 0.5;
const AUTO_JOIN_SCORE_THRESHOLD = 0.55;

/**
 * Deterministically decide whether a set of imported workspace tables should be
 * auto-appended (high schema overlap), auto-joined (high-confidence join key),
 * or left separate (`none`).
 */
export function planAutoFusion(items: WorkspaceTableItem[]): AutoFusionPlan {
  if (items.length < 2) {
    return {
      strategy: 'none',
      reason: '表数量不足 2 张',
    };
  }

  const overlap = computeSchemaOverlap(items.map((item) => item.table));
  if (overlap >= AUTO_APPEND_OVERLAP_THRESHOLD) {
    return {
      strategy: 'append',
      itemIds: items.map((item) => item.id),
      overlap,
    };
  }

  const ordered =
    items.length === 2
      ? [...items].sort((a, b) => b.table.rows.length - a.table.rows.length)
      : [...items]
          .sort((a, b) => b.table.rows.length - a.table.rows.length)
          .slice(0, 2);

  const [left, right] = ordered;
  if (left && right) {
    if (right.table.columns.length >= 2) {
      const topCandidate = suggestJoinCandidates(left.table, right.table)[0];
      if (
        topCandidate &&
        topCandidate.overlapRate >= AUTO_JOIN_OVERLAP_THRESHOLD &&
        topCandidate.score >= AUTO_JOIN_SCORE_THRESHOLD
      ) {
        return {
          strategy: 'join',
          leftId: left.id,
          rightId: right.id,
          candidate: topCandidate,
        };
      }
    }

    if (left.table.columns.length >= 2) {
      const reverseCandidate = suggestJoinCandidates(right.table, left.table)[0];
      if (
        reverseCandidate &&
        reverseCandidate.overlapRate >= AUTO_JOIN_OVERLAP_THRESHOLD &&
        reverseCandidate.score >= AUTO_JOIN_SCORE_THRESHOLD
      ) {
        return {
          strategy: 'join',
          leftId: right.id,
          rightId: left.id,
          candidate: reverseCandidate,
        };
      }
    }
  }

  return {
    strategy: 'none',
    reason: '各表字段结构差异较大且未检测到高置信度关联键',
  };
}

