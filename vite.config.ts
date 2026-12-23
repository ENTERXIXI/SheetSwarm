import { defineConfig } from 'vitest/config';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const isSingleFile = mode === 'singlefile';

  return {
    base: './',
    plugins: isSingleFile ? [viteSingleFile()] : [],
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
