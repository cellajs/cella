// review:reviewed by:flipvanhaaren (2026-12-12, c07c8435)

import { defineConfig, type RolldownOptions } from 'rolldown';
import { serviceBundleExternals } from '../shared/src/service/bundle-externals.ts';
import pkg from './package.json' with { type: 'json' };
import { appEntries, appKeepOnDisk } from './src/bundle-config.app.ts';

const { external } = serviceBundleExternals(appKeepOnDisk, pkg.dependencies);

const entries = {
  main: 'src/main.ts',
  'otel-log-transport': '../shared/src/telemetry/otel-log-transport.ts',
  ...appEntries,
};

export default defineConfig(
  Object.entries(entries).map(
    ([name, input], index): RolldownOptions => ({
      input: { [name]: input },
      platform: 'node',
      tsconfig: 'tsconfig.json',
      external,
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
