import eslint from '@eslint/js'
import prettier from 'eslint-config-prettier'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['node_modules', 'cdk.out', 'dist', 'coverage'] },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  prettier,
)
