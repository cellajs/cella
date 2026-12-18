// review:unreviewed

import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { transform } from 'oxc-transform-react';
import { reactCompilerOptions } from './react-compiler.ts';

// The build's compile step without the bundle, which `pnpm check` runs: code the build would refuse fails here first.
const sourceDir = path.resolve(import.meta.dirname, '../src');
const notBuilt = /\.(test|stories|gen)\.|\.d\.ts$|(^|[\\/])(tests|stories)[\\/]/;
const files = globSync('**/*.{ts,tsx}', { cwd: sourceDir }).filter((file) => !notBuilt.test(file));

const refusals: string[] = [];
for (const file of files) {
  const filename = path.join(sourceDir, file);
  const result = await transform(filename, readFileSync(filename, 'utf8'), {
    jsx: { runtime: 'automatic' },
    reactCompiler: reactCompilerOptions,
    sourcemap: false,
  });
  if (result.fatal) refusals.push(...result.errors.map((error) => error.codeframe ?? `${file}: ${error.message}`));
}

if (refusals.length) {
  console.error(refusals.join('\n'));
  console.error('\nThe React Compiler refuses the code above, and the frontend build fails on it.');
  process.exit(1);
}
