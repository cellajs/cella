// review:unreviewed

import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { transform } from 'oxc-transform-react';
import { reactCompilerOptions } from './react-compiler.ts';

// The build's compile step without the bundle, which `pnpm check` runs: code the build would reject fails here first.
const sourceDir = path.resolve(import.meta.dirname, '../src');
const notBuilt = /\.(test|stories|gen)\.|\.d\.ts$|(^|[\\/])(tests|stories)[\\/]/;
const files = globSync('**/*.{ts,tsx}', { cwd: sourceDir }).filter((file) => !notBuilt.test(file));

const rejections: string[] = [];
for (const file of files) {
  const filename = path.join(sourceDir, file);
  const result = await transform(filename, readFileSync(filename, 'utf8'), {
    jsx: { runtime: 'automatic' },
    reactCompiler: reactCompilerOptions,
    sourcemap: false,
  });
  if (result.fatal) rejections.push(...result.errors.map((error) => error.codeframe ?? `${file}: ${error.message}`));
}

if (rejections.length) {
  console.error(rejections.join('\n'));
  console.error('\nThe React Compiler rejects the code above, and the frontend build fails on it.');
  process.exit(1);
}
