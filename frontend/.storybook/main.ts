// review:unreviewed

import process from 'node:process';
import type { StorybookConfig } from '@storybook/react-vite';
import tailwindcss from '@tailwindcss/vite';
import { appConfig, servicePaths } from 'shared';
import type { Plugin } from 'vite';
import { docsFrontmatter } from '../vite/docs-frontmatter.ts';
import { sdkStatic } from '../vite/sdk-static.ts';

// The service worker plugin is app-only; stories get no service worker.
const serwistStub: Plugin = {
  name: 'storybook-serwist-stub',
  resolveId: (id) => (id === 'virtual:serwist' ? '\0serwist-stub' : undefined),
  load: (id) => (id === '\0serwist-stub' ? 'export const getSerwist = async () => undefined;' : undefined),
};

const config: StorybookConfig = {
  stories: ['../src/**/*.stories.@(js|jsx|mjs|ts|tsx)'],
  core: {
    disableTelemetry: true,
  },
  // The docgen server reads props through TypeScript's own API; builder docgen and its packages stay off.
  typescript: { reactDocgen: false },
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y', '@storybook/addon-vitest'],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
  viteFinal: async (config) => {
    config.resolve = config.resolve || {};
    config.resolve.tsconfigPaths = true;
    // Mirror frontend/vite.config.ts process.env define for browser context
    config.define = {
      ...config.define,
      'process.env': {
        NODE_ENV: JSON.stringify(process.env.NODE_ENV || 'development'),
      },
      __DEV_TOOLS__: 'true',
      __APP_VERSION__: JSON.stringify('storybook'),
    };
    // The vitest storybook project applies only this viteFinal and misses Tailwind from frontend/vite.config.ts.
    const hasTailwind = (config.plugins ?? []).flat(2).some((plugin) => plugin && 'name' in plugin && plugin.name.startsWith('@tailwindcss/vite'));
    const hasPlugin = (name: string) => (config.plugins ?? []).flat(2).some((plugin) => plugin && 'name' in plugin && plugin.name === name);
    // Every virtual module the app imports must resolve: an unresolved import makes Vite reload the tests mid-run.
    config.plugins = [
      ...(config.plugins ?? []),
      ...(hasTailwind ? [] : [tailwindcss()]),
      ...(hasPlugin('docs-frontmatter') ? [] : [docsFrontmatter()]),
      ...(hasPlugin('sdk-static') ? [] : [sdkStatic()]),
      serwistStub,
    ];
    // The email stories render backend HTML: proxy the dev preview route so their fetch stays same-origin.
    config.server = {
      ...config.server,
      proxy: { ...config.server?.proxy, [`${servicePaths.backend}/dev/emails`]: { target: `http://localhost:${appConfig.services.backend.port}` } },
    };
    return config;
  },
};
export default config;
