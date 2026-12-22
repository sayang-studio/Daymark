// ESLint's configuration for the whole repository.
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    '**/dist/',
    '**/node_modules/',
    '**/coverage/',
    '**/.wrangler/',
    '**/.cloudflare/',
    'legacy/',
    '.claude/worktrees/',
    // The native project, made by `expo prebuild`.
    'apps/mobile/android/',
    'apps/mobile/modules/*/android/build/',
  ]),
  js.configs.recommended,
  tseslint.configs.strict,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
  },
  {
    // Expo, Metro and Babel load these as CommonJS.
    files: ['apps/mobile/{plugins,metro}/*.js', 'apps/mobile/*.config.js'],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // Playwright reads a fixture's dependencies from its first argument, which must be a pattern.
    files: ['e2e/**/*.ts'],
    rules: { 'no-empty-pattern': 'off' },
  },
  {
    // Core logic runs on the server and in the browser alike: no I/O, no DOM, no clock of its own.
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['node:*', '**/apps/**', '@daymark/db', '@daymark/storage'],
              message: 'packages/core has no I/O; keep this in the server or the app.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...['window', 'document', 'localStorage', 'fetch'].map((name) => ({
          name,
          message: 'packages/core runs everywhere; pass what it needs in.',
        })),
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Take `now` as an argument instead.' },
      ],
    },
  },
]);
