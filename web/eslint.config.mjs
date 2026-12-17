import parser from '@typescript-eslint/parser'
import hooks from 'eslint-plugin-react-hooks'

export default [
  { ignores: ['**/*.generated.ts', '.local/**', 'dist/**', '.cache/**', 'delivery/**'] },
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx,mjs}', '*.mjs'],
    rules: {
      'no-constant-condition': 'error',
      'no-dupe-else-if': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'no-unsafe-optional-chaining': 'error',
      'no-fallthrough': 'error',
      'no-self-assign': 'error',
      'no-async-promise-executor': 'error',
      'no-promise-executor-return': 'error',
      'no-debugger': 'error',
      'no-sparse-arrays': 'error',
      'no-cond-assign': 'error',
      'no-duplicate-imports': ['error', { allowSeparateTypeImports: true }],
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { parser },
    plugins: { 'react-hooks': hooks },
    rules: { 'react-hooks/rules-of-hooks': 'error' },
  },
  { files: ['**/*.mjs'], rules: { 'no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
]
