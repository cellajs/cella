// review:reviewed by:flipvanhaaren (2026-12-12, b814eb2e)

import path from 'node:path';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig, type TestProjectConfiguration } from 'vitest/config';

// The storybook project needs Playwright and a Storybook server: it joins only runs started from this directory.
const standaloneRun = path.resolve(process.cwd()) === import.meta.dirname;

export default defineConfig({
  // vitest does not load vite.config.ts, so build-time literals are repeated here.
  define: {
    __DEV_TOOLS__: 'true',
    __APP_VERSION__: JSON.stringify('test-release'),
  },
  // Top-level alias: this config also works when the root vitest config loads it as a single project.
  resolve: {
    alias: {
      '~': path.resolve(import.meta.dirname, './src'),
      '#json': path.resolve(import.meta.dirname, '../shared/json'),
    },
  },
  test: {
    passWithNoTests: true,
    // Silences console noise in both the root and the standalone runs.
    setupFiles: ['./vitest.setup.ts'],
    // A developer's `.env` can turn monitoring on: only a test that stubs the flag starts it.
    env: { VITE_MONITORING: 'false' },
    projects: [
      {
        test: {
          name: 'node',
          include: ['vite/**/*.test.ts'],
          environment: 'node',
          setupFiles: ['./vitest.setup.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'unit',
          // Env stays node (most tests stub their own window); DOM tests opt in with `// @vitest-environment jsdom`.
          include: ['src/**/*.test.{ts,tsx}'],
          environment: 'node',
          setupFiles: ['./vitest.setup.ts'],
          // Node would load tus-js-client's Node build, whose dependencies the lockfile leaves out: these go through the alias below.
          server: { deps: { inline: ['@uppy/transloadit', '@uppy/tus'] } },
        },
        resolve: {
          alias: {
            '~': path.resolve(import.meta.dirname, './src'),
            '#json': path.resolve(import.meta.dirname, '../shared/json'),
            // The browser build the app bundles.
            'tus-js-client': 'tus-js-client/lib.esm/browser/index.js',
          },
        },
      },
      ...(standaloneRun
        ? ([
            {
              extends: true,
              plugins: [
                storybookTest({
                  configDir: path.join(import.meta.dirname, '.storybook'),
                  storybookScript: 'pnpm storybook --ci',
                }),
              ],

              test: {
                name: 'storybook',
                browser: {
                  enabled: true,
                  provider: playwright({}),
                  headless: true,
                  viewport: { width: 1280, height: 720 },
                  instances: [{ browser: 'chromium' }],
                },
                setupFiles: ['./.storybook/vitest.setup.ts'],
                exclude: ['**/BlockNote.stories.tsx'],
              },
            },
          ] satisfies TestProjectConfiguration[])
        : []),
    ],
  },
});
