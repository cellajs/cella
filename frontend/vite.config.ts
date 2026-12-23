// review:unreviewed

import { createRequire } from 'node:module';
import { connect } from 'node:net';
import path from 'node:path';
import { createProcessor } from '@mdx-js/mdx';
import mdx from '@mdx-js/rollup';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { serwist } from '@serwist/vite';
import rehypeShiki from '@shikijs/rehype';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import rehypeSlug from 'rehype-slug';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import { visualizer } from 'rollup-plugin-visualizer';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import svgr from 'vite-plugin-svgr';
import rootPkg from '../package.json' with { type: 'json' };
import { type AppServiceConfig, appBackendServicePaths, appConfig, servicePaths } from '../shared/index.ts';
import { checkoutRelease } from '../shared/src/service/checkout-release.ts';
import { shortLinkPath } from '../shared/src/short-link.ts';
import { frontendDevPort } from '../shared/src/tool-ports.ts';
import { escapeRegExp } from '../shared/src/utils/escape-regexp.ts';
import { objectKeys } from '../shared/src/utils/object-keys.ts';
import { sleep } from '../shared/src/utils/sleep.ts';
import { codeTheme } from './src/utils/code-theme.ts';
import { changelogReleases } from './vite/changelog-releases.ts';
import { codeSplitting } from './vite/code-splitting.ts';
import { docsEditor } from './vite/docs-editor.ts';
import { docRouteOf, docsFrontmatter, repoDocRouteMap } from './vite/docs-frontmatter.ts';
import { indexHtml } from './vite/index-html.ts';
import { localesPlugin } from './vite/locales-plugin.ts';
import { precompress } from './vite/precompress.ts';
import { reactCompilerOptions } from './vite/react-compiler.ts';
import { remarkLinkRepoPaths, remarkRepoDocIntro } from './vite/remark-link-repo-paths.ts';
import { sdkStatic } from './vite/sdk-static.ts';
import { webManifest } from './vite/web-manifest.ts';

const isStorybook = process.env.STORYBOOK === 'true';
// Set by `pnpm deps:bundle:analyze`.
const isAnalyze = process.env.ANALYZE === 'true';
// Set by the deploy build: the inline import map runs only under a policy with its hash, which the host's proxy sends.
const writesImportMap = process.env.CHUNK_IMPORT_MAP === 'true';
const isDev = appConfig.mode === 'development';

const frontendUrl = new URL(appConfig.frontendUrl);
// Tunnel mode: frontendUrl is the public ngrok origin (no port); Vite still listens locally.
const isTunneled = frontendUrl.hostname !== 'localhost';
const devPort = frontendDevPort();
// A tunnel serves any visitor, and an edit writes source files. `pnpm offline` builds production React in development mode.
const canEditDocs = isDev && process.env.NODE_ENV !== 'production' && !isTunneled;

const repoRoot = path.resolve(import.meta.dirname, '..');
const docsDir = path.resolve(import.meta.dirname, 'src/content/docs');

// Relative links in repo docs open the target's docs wrapper page, or the file on GitHub when no wrapper imports it.
const repoDocRoutes = repoDocRouteMap(docsDir, repoRoot);
const repoLinks = { repoRoot, repoUrl: appConfig.repositoryUrl ?? '', docRoutes: repoDocRoutes };

// How a page parses: the in-page editor reads a file with the plugins that render it.
const syntaxPlugins = [remarkFrontmatter, remarkGfm];

// `VITE_PAGE_EDITOR=true` in `.env` turns the in-page editor on. Vite reads that file for the browser alone, and the config reads the flag from it.
const hasPageEditor = canEditDocs && loadEnv('development', import.meta.dirname, 'VITE_').VITE_PAGE_EDITOR === 'true';
const pageEditor = hasPageEditor
  ? (await import('@cellajs/cli/page-editor')).pageEditor({
      repoRoot,
      // Release tooling writes the changelog: an edit would not last.
      routeOf: (file) => (path.basename(file) === 'CHANGELOG.md' ? undefined : docRouteOf(docsDir, repoRoot, file)),
      createProcessor,
      syntaxPlugins,
    })
  : null;

// Reports the same release as the images: the builder's `RELEASE_SHA`, else the checkout's commit, else 'unknown'.
const releaseSha = process.env.RELEASE_SHA || checkoutRelease();

/** Proxies RFC 8414 and 9728 metadata at `/.well-known/<name><prefix>` to `<prefix>/.well-known/<name>`, as Caddy redirects it. */
const metadataProxy = (name: 'oauth-authorization-server' | 'oauth-protected-resource', prefix: string, port: number) => {
  const location = `/.well-known/${name}`;
  return { [`${location}${prefix}`]: { target: `http://localhost:${port}`, rewrite: (url: string) => `${url.slice(location.length)}${location}` } };
};

/** Proxy key for a service path as a whole first segment: `/apiary` stays the app's. Vite reads a `^` key as a regex over path and query. */
const segmentKey = (path: string) => `^${escapeRegExp(path)}(?:[/?]|$)`;

const appServiceProxies = Object.fromEntries(
  objectKeys(appBackendServicePaths).map((slug) => {
    const { port }: AppServiceConfig = appConfig.services[slug];
    return [segmentKey(appBackendServicePaths[slug]), { target: `http://localhost:${port}` }] as const;
  }),
);

/** Milliseconds a proxied request waits for the API's port. Past them the proxy forwards it, and Vite logs the rejection. */
const apiWaitMs = 20_000;

/** Resolves once `port` accepts a connection, or after `apiWaitMs`. */
async function waitForPort(port: number): Promise<void> {
  const deadline = Date.now() + apiWaitMs;
  while (Date.now() < deadline) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = connect({ port }, () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => resolve(false));
    });
    if (open) return;
    await sleep(200);
  }
}

export default defineConfig({
  logLevel: isDev ? 'info' : 'warn',
  // Vite rejects a second dev server on a live cache folder: a stack at a `DEV_PORT_OFFSET` gets a folder per offset.
  ...(appConfig.devPortOffset ? { cacheDir: path.resolve(import.meta.dirname, `node_modules/.vite-${appConfig.devPortOffset}`) } : {}),
  server: {
    host: process.env.DEV_HOST || '127.0.0.1',
    port: devPort,
    strictPort: true,
    // Same origin in development: each service serves under its own prefix and needs no path rewrite.
    proxy: {
      [segmentKey(servicePaths.backend)]: {
        target: `http://localhost:${appConfig.services.backend.port}`,
        // A page open while the API starts or restarts waits for it: a rejected request shows the page its down alert.
        bypass: () => waitForPort(appConfig.services.backend.port),
        // A stream cut off by a stopping API closes without ending, and the proxy would keep its browser side open.
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyRes, _req, res) => {
            proxyRes.on('close', () => {
              if (!proxyRes.complete) res.destroy();
            });
          });
        },
      },
      // Production's Caddy redirects a short link to the same path under the API's links.
      [shortLinkPath]: { target: `http://localhost:${appConfig.services.backend.port}`, rewrite: (path) => `${servicePaths.backend}/links${path}` },
      [segmentKey(servicePaths.yjs)]: { target: `ws://localhost:${appConfig.services.yjs.port}`, ws: true },
      [segmentKey(servicePaths.mcp)]: { target: `http://localhost:${appConfig.services.mcp.port}` },
      [segmentKey(servicePaths.oauth)]: { target: `http://localhost:${appConfig.services.oauth.port}` },
      ...appServiceProxies,
      ...metadataProxy('oauth-authorization-server', servicePaths.oauth, appConfig.services.oauth.port),
      ...metadataProxy('oauth-protected-resource', servicePaths.backend, appConfig.services.backend.port),
      ...metadataProxy('oauth-protected-resource', servicePaths.mcp, appConfig.services.mcp.port),
    },
    // Behind a tunnel, browser errors come from any visitor: Vite forwards none to the terminal.
    ...(isTunneled
      ? { allowedHosts: [frontendUrl.hostname], ws: { protocol: 'wss', host: frontendUrl.hostname, clientPort: 443 }, forwardConsole: false }
      : {}),
    // The SDK generator churns temp files in `sdk/src`, and `.claude` holds agent worktrees the watcher would stall on.
    watch: { ignored: ['**/backend/**', '**/sdk/src/**', `${repoRoot}/.claude/**`] },
    warmup: { clientFiles: ['./src/main.tsx'] },
    // Serves only the files the app imports: no other file of the checkout reaches a visitor, one behind a tunnel included.
    fs: { strict: 'extended', allow: [] },
  },
  preview: { port: devPort },
  build: {
    rolldownOptions: {
      // The minifier drops console.debug calls along with other unused pure code.
      treeshake: { manualPureFunctions: ['console.debug'] },
      // Names the start-up chunks and the two the service worker leaves out of its precache; Rolldown splits the rest.
      output: { codeSplitting },
    },
    // Source maps are public by choice for an open-source frontend; a closed-source app sets 'hidden'.
    sourcemap: !isDev,
    minify: !isDev,
    chunkImportMap: writesImportMap,
  },
  // Excluding `sdk` picks up a regenerated SDK without a restart; `react-scan` loads only on demand.
  // The scan cannot follow `virtual:serwist`: unlisted, `@serwist/window` is found mid-load and Vite reloads the page.
  optimizeDeps: { include: ['@serwist/window'], exclude: ['sdk', 'react-scan'] },
  clearScreen: false,
  // `BUNDLED_DEV=true pnpm dev` serves the app bundled as a build does, in Vite's experimental mode.
  experimental: { bundledDev: process.env.BUNDLED_DEV === 'true' },
  plugins: [
    // The app works only at `frontendUrl`: the loopback address Vite binds is another origin to the API's URLs.
    {
      name: 'print-frontend-url',
      apply: 'serve',
      configureServer(server) {
        const printUrls = server.printUrls.bind(server);
        server.printUrls = () => {
          if (server.resolvedUrls) server.resolvedUrls.local = [`${appConfig.frontendUrl}/`];
          printUrls();
        };
      },
    },
    // Must run before `react()`.
    tanstackRouter({
      target: 'react',
      autoCodeSplitting: true,
      routesDirectory: 'src/routes',
      generatedRouteTree: 'src/routes/routeTree.gen.ts',
      // Helpers beside the routes without the `-` prefix: the router and the generated tree
      routeFileIgnorePattern: '(router\\.ts|routeTree\\.gen\\.ts)$',
    }),
    // Compiles content and repository Markdown to React before the React plugin; MDX pages import the repo docs.
    {
      enforce: 'pre' as const,
      ...mdx({
        // Root-level SHOUTCASE .md files compile too: an app keeps its release-please CHANGELOG.md at the repo root.
        include: /\/(src\/content\/docs\/.*\.(md|mdx)|(cella\/)?[A-Z][A-Z_]*\.md|[a-z-]+\/README\.md)$/,
        format: 'detect',
        // Follows NODE_ENV, as React's runtime does: `pnpm offline` builds production React in development mode.
        development: process.env.NODE_ENV !== 'production',
        // MDXProvider context reaches the repo docs a wrapper page imports; a `components` prop does not.
        providerImportSource: '@mdx-js/react',
        remarkPlugins: [
          ...syntaxPlugins,
          // Before the plugins that change the tree: a block's place and text are those of its source file.
          ...(pageEditor ? [pageEditor.remarkPlugin] : []),
          remarkRepoDocIntro,
          [remarkLinkRepoPaths, repoLinks],
        ],
        // Heading extraction in `vite/docs-frontmatter.ts` must produce the same ids, scroll-spy prefix included.
        rehypePlugins: [
          [rehypeSlug, { prefix: 'spy-' }],
          // Highlighting at build time needs no runtime highlighter and no CSP or WASM handling.
          [
            rehypeShiki,
            {
              theme: codeTheme,
              langs: ['typescript', 'bash', 'text'],
              defaultLanguage: 'text',
              fallbackLanguage: 'text',
              addLanguageClass: true,
            },
          ],
        ],
      }),
    },
    // The docs sidebar and table read this index and import no page body; the plugin also serves and emits /llms.txt.
    docsFrontmatter({ ...repoLinks, name: appConfig.name, description: appConfig.description, siteUrl: appConfig.frontendUrl }),
    // Dev only: the pages table edits frontmatter and reparents pages by rewriting and moving the md and mdx files.
    ...(canEditDocs ? [docsEditor()] : []),
    ...(pageEditor ? [pageEditor.vitePlugin] : []),
    // Must run before `react()`; the template has no `*.svg?react` import, but apps do.
    svgr({ include: '**/*.svg?react' }),
    react({
      // Docs bodies are Fast Refresh boundaries.
      include: /\.(mdx?|[jt]sx?)$/,
      // Runs through the optional oxc-transform-react package.
      compiler: reactCompilerOptions,
    }),
    {
      name: 'react-compiler-compiled',
      apply: 'build',
      // A `react()` option that misses the app's files would turn the compiler off with no other signal.
      generateBundle(_options, bundle) {
        const compiled = Object.values(bundle).some(
          (output) => output.type === 'chunk' && output.moduleIds.some((id) => /[\\/]react[\\/]compiler-runtime\.js$/.test(id)),
        );
        if (!compiled) this.error('React Compiler output is missing: no module imports react/compiler-runtime. Check react({ compiler }).');
      },
    } satisfies Plugin,
    tailwindcss(),
    localesPlugin({
      srcDir: path.resolve(import.meta.dirname, '../shared/locales'),
      cacheDir: path.resolve(import.meta.dirname, '../.vscode/.locales-cache'),
    }),
    // Serves the API docs assets from `sdk/gen` at /static without bundling them.
    sdkStatic(),
    indexHtml(),
    // Debug ids let an event name each frame's map; maps upload only with a token and `SENTRY_URL`, to that URL alone.
    ...(!isDev && !isStorybook
      ? sentryVitePlugin({
          telemetry: false,
          release: { name: releaseSha, inject: false, create: false, finalize: false, setCommits: false },
          sourcemaps: { injectDebugIds: true, upload: !!(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_URL) },
        })
      : []),
    ...(isAnalyze ? [visualizer({ filename: 'stats/bundle.html', template: 'treemap', gzipSize: true, brotliSize: true })] : []),
    // Only a deployed build ships the Brotli copies.
    ...(!isDev && !isAnalyze && !isStorybook ? [precompress()] : []),
    ...(appConfig.has.pwa && !isStorybook
      ? [
          webManifest(),
          ...serwist({
            swSrc: 'src/service-worker/sw.ts',
            swDest: 'sw.js',
            globDirectory: path.resolve(import.meta.dirname, 'dist'),
            // `mjs` matches the pdf.js worker, which renders a stored PDF attachment offline.
            globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,woff2,webmanifest}'],
            // `gleap-*` and `maps-*` need the network; a font's Latin Extended file loads only for a page using its glyphs.
            // The `grammars-*` chunks stay precached: code blocks highlight offline.
            globIgnores: ['**/gleap-*.js', '**/maps-*.{js,css}', '**/static/common/flags/**/*', '**/static/ui/*-latin-ext-*'],
            // Serwist leaves a larger file out of the precache, and its warning shows only at the `info` log level.
            maximumFileSizeToCacheInBytes: 100 * 1024 * 1024,
          }),
        ]
      : []),
  ],
  resolve: {
    // Repo docs outside this package resolve their JSX runtime and MDX provider to the frontend's copies.
    dedupe: ['yjs', 'react', 'react-dom', '@mdx-js/react'],
    alias: {
      '#json': path.resolve(import.meta.dirname, '../shared/json'),
      '~': path.resolve(import.meta.dirname, './src'),
      // pdf.js rejects a worker of another version: the worker comes from the pdfjs-dist copy react-pdf pins.
      '#pdfjs': path.dirname(createRequire(createRequire(import.meta.url).resolve('react-pdf')).resolve('pdfjs-dist/package.json')),
    },
  },
  define: {
    // The browser re-evaluates `app-config.ts` from these keys; `NODE_ENV` alone would bake in production.
    // The browser cannot derive the dev port offset from the checkout: it is passed resolved.
    'process.env': {
      ...Object.fromEntries(['NODE_ENV', 'APP_MODE'].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]])),
      ...(appConfig.devPortOffset ? { DEV_PORT_OFFSET: String(appConfig.devPortOffset) } : {}),
    },
    __BACKEND_URL__: JSON.stringify(appConfig.apiUrl),
    __APP_VERSION__: JSON.stringify(releaseSha),
    __PKG_VERSION__: JSON.stringify(rootPkg.version),
    // Only the service worker reads it: a waiting worker tells the reload prompt the releases it brings.
    __RELEASES__: JSON.stringify(changelogReleases(path.resolve(import.meta.dirname, 'src/content/docs'), rootPkg.version)),
    // Only the service worker reads it: a value here keeps the default config out of the worker's bundle.
    __SERVICE_PATHS__: JSON.stringify(Object.values(servicePaths)),
    // A literal lets Rolldown fold the devtools branch away, keeping the react-scan chunk out of production.
    __DEV_TOOLS__: JSON.stringify(appConfig.mode !== 'production'),
  },
});
