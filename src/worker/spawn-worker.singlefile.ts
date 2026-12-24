/**
 * Single-file offline HTML stub: always returns null so ComputeClient uses
 * main-thread async fallback and zero external worker files are emitted.
 */
export function createComputeWorker(): Worker | null {
  return null;
}
