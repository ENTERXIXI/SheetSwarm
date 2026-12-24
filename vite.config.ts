import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const isSingleFile = mode === 'singlefile';

  return {
    base: './',
    plugins: isSingleFile ? [viteSingleFile()] : [],
    resolve: isSingleFile
      ? {
          alias: [
            {
              find: /^\.\/spawn-worker$/,
              replacement: fileURLToPath(
                new URL('./src/worker/spawn-worker.singlefile.ts', import.meta.url),
              ),
            },
          ],
        }
      : undefined,
    worker: {
      format: 'es',
    },
    build: {
      outDir: isSingleFile ? 'dist-single' : 'dist',
      target: 'es2022',
    },
    test: {
      environment: 'node',
      include: ['tests/**/*.test.ts'],
    },
  };
});
