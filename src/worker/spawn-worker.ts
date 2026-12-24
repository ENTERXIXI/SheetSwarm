/**
 * Spawns the module Web Worker in standard Web builds.
 * Replaced via Vite alias in `singlefile` builds so zero external worker assets are emitted.
 */
export function createComputeWorker(): Worker | null {
  if (import.meta.env.MODE === 'singlefile' || typeof Worker === 'undefined') {
    return null;
  }
  return new Worker(new URL('./compute.worker.ts', import.meta.url), {
    type: 'module',
  });
}
