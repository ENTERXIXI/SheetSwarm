/**
 * M3 High-Resolution Long PNG Exporter (Native Canvas 2D, zero extra dependencies).
 * Composes header banner, KPI cards, Chinese insights, and offscreen 2x ECharts PNGs
 * into a single shareable Retina PNG Blob.
 */

import type { WorkbookExportPayload } from '../core/types';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const rawPara of paragraphs) {
    const para = rawPara.trim();
    if (!para) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of para) {
      const candidate = current + ch;
      if (ctx.measureText(candidate).width > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch;
      } else {
        current = candidate;
      }
    }
    if (current) {
      lines.push(current);
    }
  }
  return lines;
}

function truncateTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (!text || maxWidth <= 0) {
    return '';
  }
  if (ctx.measureText(text).width <= maxWidth) {
    return text;
  }
  const ellipsis = '…';
  if (ctx.measureText(ellipsis).width > maxWidth) {
    return '';
  }
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = `${text.slice(0, mid)}${ellipsis}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return `${text.slice(0, low)}${ellipsis}`;
}

function loadImage(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

const MAX_SAFE_CANVAS_PIXELS = 14_000_000;

/**
 * Render a high-DPI long dashboard PNG image Blob using native Canvas 2D.
 */
export async function exportDashboardToLongPng(
  payload: WorkbookExportPayload,
): Promise<Blob> {
  const { table, dashboard, chartImages, insights, aiSummaryText } = payload;
  const exportedAt =
    payload.exportedAt ?? new Date().toISOString().replace('T', ' ').slice(0, 19);

  const logicalWidth = 1200;
  const pad = 32;
  const contentWidth = logicalWidth - pad * 2;
  const gap = 18;
  const fontSans =
    '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif';

  // Measure insight text heights on a scratch canvas first
  const scratch = document.createElement('canvas');
  const mCtx = scratch.getContext('2d');
  if (!mCtx) {
    throw new Error('当前浏览器不支持 Canvas 2D 渲染上下文，无法导出 PNG。');
  }

  const trimmedAi = aiSummaryText?.trim() ?? '';
  const insightEntries: Array<{ title: string; lines: string[] }> = [];

  mCtx.font = `400 13px ${fontSans}`;
  if (trimmedAi) {
    insightEntries.push({
      title: 'AI 脱敏经营洞察',
      lines: wrapLines(mCtx, trimmedAi, contentWidth - 44),
    });
  } else {
    for (const item of insights) {
      insightEntries.push({
        title: item.title,
        lines: wrapLines(mCtx, item.detail, contentWidth - 44),
      });
    }
  }

  // Decode chart images concurrently
  const loadedCharts = await Promise.all(
    chartImages.map(async (spec) => ({
      spec,
      image: await loadImage(spec.dataUrl),
    })),
  );
  const readyCharts = loadedCharts.filter(
    (entry): entry is { spec: (typeof chartImages)[number]; image: HTMLImageElement } =>
      entry.image !== null,
  );

  // Compute exact dynamic height
  const headerH = 112;
  const kpiH = 112;
  const lineH = 21;
  let insightsBlockH = 44;
  for (const block of insightEntries) {
    insightsBlockH += 26 + block.lines.length * lineH + 14;
  }
  insightsBlockH = Math.max(insightsBlockH, 92);

  const cols = 2;
  const cardW = (contentWidth - gap) / cols;
  const chartImgW = cardW - 28;
  const chartImgH = Math.round((chartImgW * 420) / 760);
  const chartCardH = 62 + chartImgH + 16;
  const chartRows = Math.ceil(readyCharts.length / cols);
  const chartsSectionH =
    chartRows > 0 ? 38 + chartRows * chartCardH + Math.max(0, chartRows - 1) * gap : 0;
  const footerH = 44;

  const totalHeight =
    pad +
    headerH +
    gap +
    kpiH +
    gap +
    insightsBlockH +
    (chartsSectionH > 0 ? gap + chartsSectionH : 0) +
    gap +
    footerH +
    pad;

  // Guard against iOS Safari 16.7M canvas pixel limit (cap at 14M pixels)
  const logicalPixels = logicalWidth * totalHeight;
  const pixelRatio =
    logicalPixels * 4 <= MAX_SAFE_CANVAS_PIXELS
      ? 2
      : Math.max(
          1,
          Math.floor(Math.sqrt(MAX_SAFE_CANVAS_PIXELS / Math.max(logicalPixels, 1)) * 10) /
            10,
        );

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(logicalWidth * pixelRatio);
  canvas.height = Math.ceil(totalHeight * pixelRatio);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法初始化 PNG 导出画布。');
  }
  ctx.scale(pixelRatio, pixelRatio);

  // Background
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, logicalWidth, totalHeight);

  let y = pad;

  // 1. Header Banner
  const heroGrad = ctx.createLinearGradient(pad, y, pad + contentWidth, y + headerH);
  heroGrad.addColorStop(0, '#0f172a');
  heroGrad.addColorStop(1, '#1d4ed8');
  drawRoundedRect(ctx, pad, y, contentWidth, headerH, 16);
  ctx.fillStyle = heroGrad;
  ctx.fill();

  // Measure right badge first so left title/meta never overlap it
  const badgeText = 'SheetSwarm · 100% 本地确定性计算';
  ctx.font = `600 12px ${fontSans}`;
  const badgeW = ctx.measureText(badgeText).width + 26;
  const heroTextMaxW = Math.max(240, contentWidth - badgeW - 64);

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 24px ${fontSans}`;
  ctx.fillText(
    truncateTextToWidth(ctx, dashboard.title, heroTextMaxW),
    pad + 26,
    y + 46,
  );

  ctx.fillStyle = '#cbd5e1';
  ctx.font = `400 13.5px ${fontSans}`;
  const heroMetaText = `数据源：${table.sourceName}  ·  ${dashboard.rowCount.toLocaleString('en-US')} 行 × ${dashboard.columnCount} 列  ·  导出时间：${exportedAt}`;
  ctx.fillText(
    truncateTextToWidth(ctx, heroMetaText, heroTextMaxW),
    pad + 26,
    y + 78,
  );

  // Right badge
  ctx.font = `600 12px ${fontSans}`;
  drawRoundedRect(ctx, pad + contentWidth - badgeW - 22, y + 36, badgeW, 34, 17);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#e0f2fe';
  ctx.fillText(badgeText, pad + contentWidth - badgeW - 9, y + 57);

  y += headerH + gap;

  // 2. KPI Cards
  const kpiList = dashboard.metrics.slice(0, 4);
  const kpiCount = Math.max(kpiList.length, 1);
  const kpiCardW = (contentWidth - gap * (kpiCount - 1)) / kpiCount;
  const kpiTextMaxW = Math.max(80, kpiCardW - 32);

  kpiList.forEach((metric, idx) => {
    const x = pad + idx * (kpiCardW + gap);
    drawRoundedRect(ctx, x, y, kpiCardW, kpiH, 12);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.font = `600 13px ${fontSans}`;
    ctx.fillText(truncateTextToWidth(ctx, metric.label, kpiTextMaxW), x + 16, y + 30);

    ctx.fillStyle = '#0f172a';
    ctx.font = `700 24px ${fontSans}`;
    ctx.fillText(
      truncateTextToWidth(ctx, metric.formattedValue, kpiTextMaxW),
      x + 16,
      y + 68,
    );

    if (metric.formula) {
      ctx.fillStyle = '#2563eb';
      ctx.font = `500 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      ctx.fillText(
        truncateTextToWidth(ctx, metric.formula, kpiTextMaxW),
        x + 16,
        y + 94,
      );
    }
  });

  y += kpiH + gap;

  // 3. Insights Section
  drawRoundedRect(ctx, pad, y, contentWidth, insightsBlockH, 14);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.font = `700 15px ${fontSans}`;
  ctx.fillText(
    trimmedAi ? '经营洞察摘要（脱敏 AI 生成）' : '经营洞察摘要（本地确定性引擎）',
    pad + 20,
    y + 30,
  );

  let iy = y + 54;
  for (const block of insightEntries) {
    ctx.fillStyle = '#1d4ed8';
    ctx.font = `700 13.5px ${fontSans}`;
    ctx.fillText(
      truncateTextToWidth(ctx, `● ${block.title}`, contentWidth - 40),
      pad + 20,
      iy,
    );
    iy += 22;

    ctx.fillStyle = '#334155';
    ctx.font = `400 13px ${fontSans}`;
    for (const line of block.lines) {
      if (line) {
        ctx.fillText(line, pad + 32, iy);
      }
      iy += lineH;
    }
    iy += 10;
  }

  y += insightsBlockH + gap;

  // 4. Charts 2-Column Grid
  if (readyCharts.length > 0) {
    const chartTextMaxW = Math.max(120, cardW - 32);
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 15px ${fontSans}`;
    ctx.fillText(
      `可视化看板图表（共 ${readyCharts.length} 张 · ${pixelRatio}x 高清导出）`,
      pad + 4,
      y + 22,
    );
    y += 38;

    readyCharts.forEach(({ spec, image }, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = pad + col * (cardW + gap);
      const cy = y + row * (chartCardH + gap);

      drawRoundedRect(ctx, cx, cy, cardW, chartCardH, 14);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = `700 14px ${fontSans}`;
      ctx.fillText(
        truncateTextToWidth(ctx, spec.title, chartTextMaxW),
        cx + 16,
        cy + 28,
      );

      if (spec.subtitle) {
        ctx.fillStyle = '#64748b';
        ctx.font = `400 11.5px ${fontSans}`;
        ctx.fillText(
          truncateTextToWidth(ctx, spec.subtitle, chartTextMaxW),
          cx + 16,
          cy + 48,
        );
      }

      ctx.drawImage(image, cx + 14, cy + 58, chartImgW, chartImgH);
    });

    y += chartRows * chartCardH + Math.max(0, chartRows - 1) * gap + gap;
  }

  // 5. Footer
  ctx.fillStyle = '#64748b';
  ctx.font = `400 12px ${fontSans}`;
  ctx.textAlign = 'center';
  ctx.fillText(
    truncateTextToWidth(
      ctx,
      `SheetSwarm · 本地浏览器原生合成长图 · 原始明细零上传 · ${exportedAt}`,
      contentWidth,
    ),
    logicalWidth / 2,
    y + 24,
  );
  ctx.textAlign = 'left';

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Canvas PNG 编码失败，请重试。'));
        }
      },
      'image/png',
      1,
    );
  });
}
