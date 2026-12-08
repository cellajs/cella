import { defineConfig, type RolldownOptions } from 'rolldown';
import { keepOnDisk } from '../shared/src/service/keep-on-disk.ts';
import { appEntries, appKeepOnDisk } from './src/bundle-config.app.ts';
import pkg from './package.json' with { type: 'json' };

const { external } = keepOnDisk(appKeepOnDisk, pkg.dependencies);

const entries = {
  main: 'src/main.ts',
  // pino starts the OTLP log transport by path from the bundle's folder (shared/src/telemetry/pino.ts).
  'otel-log-transport': '../shared/src/telemetry/otel-log-transport.ts',
  ...appEntries,
};

// One build per entry, so each file is self-contained.
export default defineConfig(
  Object.entries(entries).map(([name, input], index): RolldownOptions => ({
    input: { [name]: input },
    platform: 'node',
    // One tsconfig for every file. Unset, each file takes its nearest one, and a builder stage without it loses `#/*`.
    tsconfig: 'tsconfig.json',
    external,
    resolve: { mainFields: ['module', 'main'] },
    transform: { define: { __BUNDLE_MODE__: JSON.stringify('production') } },
    // An import nothing resolves would stay a bare import that crashes at start, so it fails the build.
    onLog(level, log, handler) {
      if (log.code === 'UNRESOLVED_IMPORT') return handler('error', log);
      handler(level, log);
    },
    output: { dir: 'dist', format: 'esm', sourcemap: true, codeSplitting: false, cleanDir: index === 0 },
  })),
);
