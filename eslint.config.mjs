// SPDX-License-Identifier: MIT
// Static checks for all of MightyFeed's JavaScript. ESLint is installed with the
// app's tools in android-app/ (exact versions in its package-lock.json).
//   cd android-app && npm ci && npm run lint
import { createRequire } from 'node:module';

const require = createRequire(new URL('./android-app/package.json', import.meta.url));
const js = require('@eslint/js');
const globals = require('globals');

export default [
  { ignores: ['**/node_modules/**', '**/www/**', 'android-app/android/**', 'demo/dist/**'] },
  {
    files: ['static/**/*.js', 'android-app/src/**/*.js', 'android-app/test/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser } },
    rules: { ...js.configs.recommended.rules, 'no-empty': ['error', { allowEmptyCatch: true }] },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
    rules: js.configs.recommended.rules,
  },
];
