import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildTableFromMatrix,
  decodeTextBuffer,
  parseDelimitedBytes,
  parseDelimitedText,
  parsePastedText,
} from '../src/core/adapter';

const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

describe('L1 universal adapter engine (adapter.ts)', () => {
  it('strips UTF-8 BOM and falls back cleanly to GB18030 for real Chinese ledger CSV', () => {
    const utf8WithBom = new Uint8Array([
      0xef, 0xbb, 0xbf,
      ...new TextEncoder().encode('品类,金额\n餐饮,128.5'),
    ]);
    const decodedUtf8 = decodeTextBuffer(utf8WithBom);
    expect(decodedUtf8.encoding).toBe('utf-8');
    expect(decodedUtf8.text.startsWith('品类,金额')).toBe(true);

    const gbkBytes = new Uint8Array(
      readFileSync(join(FIXTURES_DIR, 'dirty-ledger-gbk.csv')),
    );
    const decodedGbk = decodeTextBuffer(gbkBytes);
    expect(decodedGbk.encoding).toBe('gb18030');
    expect(decodedGbk.text).toContain('个人消费账单导出明细');
    expect(decodedGbk.text).toContain('阳光公寓月租');
  });

  it('auto-detects comma, tab, and semicolon delimiters and handles RFC 4180 quotes/newlines', () => {
    const tsv = '类目\t销售额\t备注\n智能穿戴\t¥12,800.00\t"第一行\n含""引号""说明"\n家居小电\t¥9,500.50\t正常';
    const parsedTsv = parseDelimitedText(tsv);
    expect(parsedTsv).toHaveLength(3);
    expect(parsedTsv[1]).toEqual([
      '智能穿戴',
      '¥12,800.00',
      '第一行\n含"引号"说明',
    ]);

    const semi = 'Region;Revenue;Growth\nEast;1200;12.5%\nSouth;980;-4.2%\n';
    const parsedSemi = parseDelimitedText(semi);
    expect(parsedSemi).toHaveLength(3);
    expect(parsedSemi[0]).toEqual(['Region', 'Revenue', 'Growth']);
    expect(parsedSemi[2]).toEqual(['South', '980', '-4.2%']);
  });

  it('skips top 5 bill preamble lines in dirty-ledger-gbk.csv and logs header_skip + cell audits', () => {
    const gbkBytes = new Uint8Array(
      readFileSync(join(FIXTURES_DIR, 'dirty-ledger-gbk.csv')),
    );
    const result = parseDelimitedBytes(gbkBytes, 'dirty-ledger-gbk.csv');

    expect(result.detectedEncoding).toBe('gb18030');
    expect(result.skippedHeaderRows).toBe(5);
    expect(result.table.rows).toHaveLength(10);
    expect(result.table.columns.map((c) => c.label)).toEqual([
      '交易日期',
      '支付账户',
      '消费类目',
      '商户名称',
      '支出金额(元)',
      '备注',
    ]);

    const dateCol = result.table.columns[0];
    const accountCol = result.table.columns[1];
    const amountCol = result.table.columns[4];
    expect(dateCol.type).toBe('date');
    expect(amountCol.type).toBe('currency');

    // Verify deterministic date normalization (YYYY/M/D, YYYY.M.D, YYYY年M月D日)
    expect(result.table.rows[0][dateCol.key]).toBe('2026-01-05');
    expect(result.table.rows[1][dateCol.key]).toBe('2026-01-14');
    expect(result.table.rows[2][dateCol.key]).toBe('2026-02-05');

    // Verify whitespace trim and currency cleaning
    expect(result.table.rows[0][accountCol.key]).toBe('招行信用卡');
    expect(result.table.rows[3][accountCol.key]).toBe('微信零钱');
    expect(result.table.rows[0][amountCol.key]).toBe(3650);
    expect(result.table.rows[2][amountCol.key]).toBe(3650);
    expect(result.table.rows[3][amountCol.key]).toBe(780);
    expect(result.table.rows[7][amountCol.key]).toBe(1280.5);

    const rules = new Set(result.table.auditLogs.map((l) => l.rule));
    expect(rules.has('header_skip')).toBe(true);
    expect(rules.has('currency_strip')).toBe(true);
    expect(rules.has('date_normalize')).toBe(true);
    expect(rules.has('trim_whitespace')).toBe(true);
    expect(result.warnings.some((w) => w.code === 'ENCODING_GB18030')).toBe(true);
    expect(result.warnings.some((w) => w.code === 'HEADER_ROWS_SKIPPED')).toBe(true);
  });

  it('strips trailing summary row and preserves quoted newlines in ecommerce-dirty.csv', () => {
    const bytes = new Uint8Array(
      readFileSync(join(FIXTURES_DIR, 'ecommerce-dirty.csv')),
    );
    const result = parseDelimitedBytes(bytes, 'ecommerce-dirty.csv');

    expect(result.detectedEncoding).toBe('utf-8');
    expect(result.skippedHeaderRows).toBe(0);
    // 10 detail rows; trailing "合计" row must be stripped
    expect(result.table.rows).toHaveLength(10);
    expect(result.warnings.some((w) => w.code === 'SUMMARY_ROW_STRIPPED')).toBe(true);

    const gmvCol = result.table.columns.find((c) => c.label === 'GMV(元)')!;
    const yoyCol = result.table.columns.find((c) => c.label === '环比增幅')!;
    const noteCol = result.table.columns.find((c) => c.label === '备注')!;

    expect(gmvCol.type).toBe('currency');
    expect(yoyCol.type).toBe('percent');

    const totalGmv = result.table.rows.reduce(
      (sum, r) => sum + Number(r[gmvCol.key] ?? 0),
      0,
    );
    expect(totalGmv).toBe(2356400);
    expect(result.table.rows[0][yoyCol.key]).toBe(0.142);
    expect(result.table.rows[7][yoyCol.key]).toBe(-0.164);
    expect(result.table.rows[0][noteCol.key]).toBe('首月大促\n含"星耀"礼盒');
  });

  it('deduplicates duplicate headers, fills empty headers, and cleans accounting negatives & Date objects', () => {
    const matrix: unknown[][] = [
      ['日期', '', '金额', '金额'],
      [new Date(Date.UTC(2026, 0, 15)), '华东', '(¥1,200.50)', 'RMB 500'],
      ['2026年2月8日', '华南', '￥2,500元', '300元'],
    ];

    const built = buildTableFromMatrix(matrix, 'manual.csv');
    expect(built.table.columns.map((c) => c.label)).toEqual([
      '日期',
      '列2',
      '金额',
      '金额_2',
    ]);
    expect(built.warnings.some((w) => w.code === 'EMPTY_HEADER_FILLED')).toBe(true);
    expect(built.warnings.some((w) => w.code === 'DUPLICATE_HEADER_RENAMED')).toBe(true);

    const [dateCol, , amt1, amt2] = built.table.columns;
    expect(built.table.rows[0][dateCol.key]).toBe('2026-01-15');
    expect(built.table.rows[1][dateCol.key]).toBe('2026-02-08');
    expect(built.table.rows[0][amt1.key]).toBe(-1200.5);
    expect(built.table.rows[0][amt2.key]).toBe(500);
    expect(built.table.rows[1][amt1.key]).toBe(2500);
  });

  it('parses clipboard TSV text and throws readable Chinese errors on empty or header-only inputs', () => {
    const pasted = parsePastedText('品类\t销售额\n数码\t1200\n家居\t850');
    expect(pasted.table.sourceName).toBe('剪贴板数据.tsv');
    expect(pasted.table.rows).toHaveLength(2);

    expect(() => buildTableFromMatrix([], 'empty.csv')).toThrow(/为空/);
    expect(() =>
      buildTableFromMatrix([['品类', '金额']], 'header-only.csv'),
    ).toThrow(/有效数据行/);
    expect(() =>
      buildTableFromMatrix(
        [
          ['品类', '金额'],
          ['合计', '1000'],
        ],
        'summary-only.csv',
      ),
    ).toThrow(/有效明细数据行/);
  });

  it('prevents plain integer discount/score columns without % from being misclassified as percent', () => {
    const matrix: unknown[][] = [
      ['商品', '折扣', '转化率', '满意度评分'],
      ['A', 85, 0.142, 92],
      ['B', 90, 0.215, 88],
      ['C', 80, 0.186, 95],
      ['D', 95, 0.125, 90],
      ['E', 88, 0.164, 91],
    ];

    const built = buildTableFromMatrix(matrix, 'discounts.xlsx');
    const discountCol = built.table.columns.find((c) => c.label === '折扣')!;
    const cvrCol = built.table.columns.find((c) => c.label === '转化率')!;
    const scoreCol = built.table.columns.find((c) => c.label === '满意度评分')!;

    // Plain integers like 85 / 92 must stay 'number' (NOT 'percent' -> 8500.0%)
    expect(discountCol.type).toBe('number');
    expect(scoreCol.type).toBe('number');
    // Decimal ratios with >=80% |v| <= 2 and ratio keyword header classify as 'percent'
    expect(cvrCol.type).toBe('percent');
    expect(built.table.rows[0][cvrCol.key]).toBe(0.142);
  });
});

