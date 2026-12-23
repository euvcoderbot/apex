import js from '@eslint/js';
import globals from 'globals';

// Bug-finding rules only; style is left alone.
const bugs = {
  'no-dupe-keys': 'error', 'no-dupe-else-if': 'error', 'no-duplicate-case': 'error', 'no-unreachable': 'error',
  'no-self-assign': 'error', 'no-unsafe-negation': 'error', 'no-unsafe-finally': 'error', 'use-isnan': 'error',
  'valid-typeof': 'error', 'no-cond-assign': ['error', 'except-parens'], 'no-func-assign': 'error',
  'no-import-assign': 'error', 'no-redeclare': 'error', 'no-sparse-arrays': 'error', 'no-compare-neg-zero': 'error',
};

export default [
  {ignores: ['node_modules/**', 'public/**', 'dist/**', '.next/**', '.vinext/**', '.wrangler/**', '.venv*/**', 'build/**', 'scripts/fixtures/**', '.apex-cache/**', '.fastf1-cache/**']},
  {files: ['**/*.{js,mjs}'], languageOptions: {ecmaVersion: 'latest', sourceType: 'module', globals: {...globals.browser, ...globals.node}}, rules: bugs},
];
