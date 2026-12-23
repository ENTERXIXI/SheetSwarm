import type { SwarmEventType } from './core/types';

const MILESTONE = 'M0';
const SUPPORTED_EVENTS: readonly SwarmEventType[] = [
  'CLEAN_CELL',
  'CALC_METRIC',
  'DRAW_CHART',
  'FLAG_ANOMALY',
];

function mountSkeleton(): void {
  const root = document.getElementById('app');
  if (!root) {
    return;
  }

  root.innerHTML = '';

  const main = document.createElement('main');
  main.style.cssText =
    'min-height:100vh;margin:0;padding:32px 20px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:#0f172a;color:#e2e8f0;font-family:system-ui,-apple-system,sans-serif;';

  const card = document.createElement('section');
  card.style.cssText =
    'max-width:640px;width:100%;padding:28px;border-radius:16px;background:#1e293b;border:1px solid #334155;box-shadow:0 16px 40px rgba(0,0,0,0.35);';

  const badge = document.createElement('span');
  badge.textContent = `${MILESTONE} · SKELETON READY`;
  badge.style.cssText =
    'display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600;letter-spacing:0.04em;background:#0ea5e922;color:#38bdf8;border:1px solid #38bdf855;';

  const title = document.createElement('h1');
  title.textContent = 'SheetSwarm · AI 多光标智能表格看板';
  title.style.cssText = 'margin:14px 0 8px;font-size:24px;line-height:1.3;color:#f8fafc;';

  const desc = document.createElement('p');
  desc.textContent =
    'M0 极简工程骨架已就绪（纯原生 TypeScript + Vite + Vitest）。当前等待架构师验收后进入 M1 视觉框架与 60fps 光标引擎开发。';
  desc.style.cssText = 'margin:0 0 18px;font-size:14px;line-height:1.6;color:#94a3b8;';

  const meta = document.createElement('div');
  meta.textContent = `SwarmEvent 协议占位：${SUPPORTED_EVENTS.join(' · ')}`;
  meta.style.cssText =
    'padding:10px 12px;border-radius:10px;background:#0f172a;border:1px solid #334155;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#cbd5e1;';

  card.append(badge, title, desc, meta);
  main.append(card);
  root.append(main);
}

mountSkeleton();
