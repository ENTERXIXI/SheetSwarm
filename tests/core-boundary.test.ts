import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(CURRENT_DIR, '..');
const SRC_DIR = join(PROJECT_ROOT, 'src');
const CORE_DIR = join(SRC_DIR, 'core');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

describe('architecture redline & core boundary guards', () => {
  it('ensures src/core/*.ts contains zero DOM or browser global symbols', () => {
    const coreFiles = collectTsFiles(CORE_DIR);
    expect(coreFiles.length).toBeGreaterThan(0);

    const forbiddenBrowserPatterns: Array<{ name: string; regex: RegExp }> = [
      { name: 'window.', regex: /\bwindow\./ },
      { name: 'document.', regex: /\bdocument\./ },
      { name: 'HTMLElement', regex: /\bHTMLElement\b/ },
      { name: 'HTMLCanvasElement', regex: /\bHTMLCanvasElement\b/ },
      { name: 'CanvasRenderingContext2D', regex: /\bCanvasRenderingContext2D\b/ },
      { name: 'localStorage', regex: /\blocalStorage\b/ },
      { name: 'sessionStorage', regex: /\bsessionStorage\b/ },
      { name: 'ResizeObserver', regex: /\bResizeObserver\b/ },
      { name: 'requestAnimationFrame', regex: /\brequestAnimationFrame\b/ },
    ];

    for (const filePath of coreFiles) {
      const code = stripComments(readFileSync(filePath, 'utf8'));
      const rel = relative(PROJECT_ROOT, filePath);
      for (const { name, regex } of forbiddenBrowserPatterns) {
        expect(code, `${rel} must not reference ${name}`).not.toMatch(regex);
      }
    }
  });

  it('forbids static top-level exceljs imports inside src/core/', () => {
    const coreFiles = collectTsFiles(CORE_DIR);
    const staticExcelJsImport =
      /^\s*import\b(?:[\s\S]*?\bfrom\s+)?['"]exceljs['"]/m;

    for (const filePath of coreFiles) {
      const code = stripComments(readFileSync(filePath, 'utf8'));
      const rel = relative(PROJECT_ROOT, filePath);
      expect(
        code,
        `${rel} must not statically import exceljs (use dynamic import('exceljs') only)`,
      ).not.toMatch(staticExcelJsImport);
    }
  });

  it('forbids full-bundle echarts imports across src/ (must use echarts/core)', () => {
    const srcFiles = collectTsFiles(SRC_DIR);
    expect(srcFiles.length).toBeGreaterThan(0);

    const fullEchartsStarImport =
      /import\s+\*\s+as\s+\w+\s+from\s+['"]echarts['"]/;
    const bareEchartsImport = /\bfrom\s+['"]echarts['"]/;

    for (const filePath of srcFiles) {
      const code = stripComments(readFileSync(filePath, 'utf8'));
      const rel = relative(PROJECT_ROOT, filePath);
      expect(
        code,
        `${rel} must not use "import * as echarts from 'echarts'"`,
      ).not.toMatch(fullEchartsStarImport);
      expect(
        code,
        `${rel} must import on-demand modules from 'echarts/core' instead of bare 'echarts'`,
      ).not.toMatch(bareEchartsImport);
    }
  });

  it('forbids Node built-in (node:*) imports across browser source src/', () => {
    const srcFiles = collectTsFiles(SRC_DIR);
    expect(srcFiles.length).toBeGreaterThan(0);

    const nodeBuiltinImport =
      /(?:\bfrom\s+|\bimport\s*\(|\brequire\s*\(|\bimport\s+)['"]node:/;

    for (const filePath of srcFiles) {
      const code = stripComments(readFileSync(filePath, 'utf8'));
      const rel = relative(PROJECT_ROOT, filePath);
      expect(
        code,
        `${rel} must not import Node built-in modules ("node:*") inside browser source`,
      ).not.toMatch(nodeBuiltinImport);
    }
  });
});
