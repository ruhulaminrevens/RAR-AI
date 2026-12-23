import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // integrations/bot: browser bots built into other sites' repos, in those sites' own style (see its README.md).
  {
    ignores: [
      'dist/**',
      'dist-companion/**',
      'node_modules/**',
      '.wrangler/**',
      'coverage/**',
      'integrations/bot/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['web/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    // Service worker template (plain JS, worker globals).
    files: ['web/sw-template.js'],
    languageOptions: {
      globals: {
        __PRECACHE__: 'readonly',
        self: 'readonly',
        caches: 'readonly',
        fetch: 'readonly',
        Request: 'readonly',
        Response: 'readonly',
        URL: 'readonly',
      },
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly', URL: 'readonly', Buffer: 'readonly' },
    },
  },
  {
    rules: {
      // Model/tool output must never be executed (docs/04_TRD.md ADR02).
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
);
