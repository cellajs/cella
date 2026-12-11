// review status:unreviewed

import { defineConfig, type RolldownOptions } from 'rolldown';
import { appKeepOnDisk } from '../backend/src/bundle-config.app.ts';
import { keepOnDisk } from '../shared/src/service/keep-on-disk.ts';
import pkg from './package.json' with { type: 'json' };

const { external } = keepOnDisk(['pg-logical-replication', ...appKeepOnDisk], pkg.dependencies);

// pino starts the OTLP log transport by path from the bundle's folder (shared/src/telemetry/pino.ts).
const entries = { main: 'src/main.ts', 'otel-log-transport': '../shared/src/telemetry/otel-log-transport.ts' };

// One build per entry, so each file is self-contained.
export default defineConfig(
  Object.entries(entries).map(
    ([name, input], index): RolldownOptions => ({
      input: { [name]: input },
      platform: 'node',
      // One tsconfig for every file: backend/src files resolve `#/*` through this one, where their own may be missing.
      tsconfig: 'tsconfig.json',
      external,
      resolve: { mainFields: ['module', 'main'] },
      transform: { define: { __BUNDLE_MODE__: JSON.stringify('production') } },
      // An unresolved import would stay a bare import that crashes at start: the build refuses it.
      onLog(level, log, handler) {
        if (log.code === 'UNRESOLVED_IMPORT') return handler('error', log);
        handler(level, log);
      },
      output: { dir: 'dist', format: 'esm', sourcemap: true, codeSplitting: false, cleanDir: index === 0 },
    }),
  ),
);
