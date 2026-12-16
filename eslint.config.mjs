import js from '@eslint/js'
import globals from 'globals'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'

export default tseslint.config(
  {
    ignores: [
      'dist',
      'dist-web',
      'src/web/pkg',
      'node_modules',
      'playwright-report',
      'test-results',
      'target',
      'src-tauri',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      eqeqeq: ['error', 'always'],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Release scripts run with Node.
    files: ['scripts/**/*.mjs', 'api/**/*.mjs'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // The browser version's service worker; the build fills in __PRECACHE__.
    files: ['web-sw/**/*.js'],
    languageOptions: { globals: { ...globals.serviceworker, __PRECACHE__: 'readonly' } },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'web-public/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Only affects hot reload in development; components share files with their hooks
      // and constants on purpose.
      'react-refresh/only-export-components': 'off',
    },
  },
)
