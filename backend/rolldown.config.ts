// review:reviewed by:flipvanhaaren (2026-12-12, c07c8435)

import { globSync } from 'node:fs';
import { basename } from 'node:path';
import { defineConfig, type RolldownOptions } from 'rolldown';
import { serviceBundleExternals } from '../shared/src/service/bundle-externals.ts';
import pkg from './package.json' with { type: 'json' };

/** A process the code starts by path, from `<bundle name>.entry.ts` in its module: each builds beside `main.js`, self-contained as `main` is. */
const moduleEntries = Object.fromEntries(
  globSync('src/modules/**/*.entry.ts', { cwd: import.meta.dirname }).map((file) => [basename(file, '.entry.ts'), file]),
);

const entries = {
  main: 'src/main.ts',
  'otel-log-transport': '../shared/src/telemetry/otel-log-transport.ts',
  ...moduleEntries,
};

export default defineConfig(
  Object.entries(entries).map(
    ([name, input], index): RolldownOptions => ({
      input: { [name]: input },
      platform: 'node',
      tsconfig: 'tsconfig.json',
      external: serviceBundleExternals(pkg.dependencies),
      resolve: { mainFields: ['module', 'main'] },
      transform: { define: { __BUNDLE_MODE__: JSON.stringify('production') } },

      onLog(level, log, handler) {
        if (log.code === 'UNRESOLVED_IMPORT') return handler('error', log);
        handler(level, log);
      },
      output: { dir: 'dist', format: 'esm', sourcemap: true, codeSplitting: false, cleanDir: index === 0 },
    }),
  ),
);
