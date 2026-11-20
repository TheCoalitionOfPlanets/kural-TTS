import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores(['.next/**', '.vinext/**', '.wrangler/**', 'dist/**', 'out/**', 'build/**', 'outputs/**', 'work/**', 'test-results/**', 'playwright-report/**', 'public/ort/**', 'public/engine/**', 'public/qwen-browser/**', 'next-env.d.ts']),
]);

export default eslintConfig;
