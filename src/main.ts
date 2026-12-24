import './ui/styles.css';
import { mountSheetSwarmApp } from './ui/app';

const PRELOAD_RELOAD_KEY = 'sheetswarm.vite.preload.reload.ts';
const PRELOAD_RELOAD_COOLDOWN_MS = 60_000;

window.addEventListener('vite:preloadError', (event) => {
  try {
    const now = Date.now();
    const lastTs = Number(
      window.sessionStorage.getItem(PRELOAD_RELOAD_KEY) ?? '0',
    );
    if (!Number.isFinite(lastTs) || now - lastTs >= PRELOAD_RELOAD_COOLDOWN_MS) {
      event.preventDefault();
      window.sessionStorage.setItem(PRELOAD_RELOAD_KEY, String(now));
      window.location.reload();
    }
  } catch {
    // Ignore storage access errors; UI banner fallback handles stale chunks
  }
});

const root = document.getElementById('app');
if (root) {
  mountSheetSwarmApp(root);
}

