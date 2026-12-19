import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
  { ignores: ['**/dist/**', '**/coverage/**', '**/generated/**', '**/test-results/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: [
      '*.mjs',
      'e2e/**/*.mjs',
      'apps/api/**/*.{js,mjs,ts}',
      'apps/web/vite.config.ts',
      'apps/web/**/*.test.ts',
      'infrastructure/**/*.mjs',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
  },
)
