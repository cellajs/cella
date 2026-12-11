// review status:unreviewed

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import mdx from '@mdx-js/rollup';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { serwist } from '@serwist/vite';
import rehypeShiki from '@shikijs/rehype';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import react from '@vitejs/plugin-react';
import rehypeSlug from 'rehype-slug';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import { visualizer } from 'rollup-plugin-visualizer';
import { defineConfig, type Plugin, type UserConfig } from 'vite';
import svgr from 'vite-plugin-svgr';
import rootPkg from '../package.json' with { type: 'json' };
import { brand } from '../shared/config/brand.gen.ts';
import { type AppServiceConfig, appBackendServicePaths, appConfig, originEnvName, servicePaths, typedEntries } from '../shared/index.ts';
import { checkoutRelease } from '../shared/src/service/checkout-release.ts';
import { shareLinkPath } from '../shared/src/share-link.ts';
import { frontendDevPort } from '../shared/src/tool-ports.ts';
import { codeTheme } from './src/utils/code-theme.ts';
import { changelogReleases } from './vite/changelog-releases.ts';
import { docsEditor } from './vite/docs-editor.ts';
import { docsFrontmatter, repoDocRouteMap } from './vite/docs-frontmatter.ts';
import { indexHtml } from './vite/index-html.ts';
import { localesPlugin } from './vite/locales-plugin.ts';
import { precompress } from './vite/precompress.ts';
import { remarkLinkRepoPaths, remarkStripRepoDocH1 } from './vite/remark-link-repo-paths.ts';
import { routerOptions } from './vite/router-options.ts';
import { sdkStatic } from './vite/sdk-static.ts';

const isStorybook = process.env.STORYBOOK === 'true';
// Set by `pnpm deps:bundle:analyze`.
const isAnalyze = process.env.ANALYZE === 'true';
const isDev = appConfig.mode === 'development';

/** Libraries only a dynamic import reaches; a library listed here stays off the boot path. */
const FEATURE_LIBS: [name: string, packages: RegExp][] = [
  ['editor', /^(@blocknote|@tiptap|@handlewithcare|prosemirror-[\w-]+|yjs|y-protocols|y-prosemirror|lib0)/],
  ['pdf', /^(pdfjs-dist|react-pdf)$/],
  ['media', /^(media-chrome|player\.style)$/],
  ['gleap', /^gleap$/],
  ['react-scan', /^react-scan$/],
  ['maps', /^maplibre-gl$/],
  ['uppy', /^(@uppy|@transloadit)/],
];

const packageOf = (id: string) => {
  if (!id.includes('node_modules')) return undefined;
  const tail = id.split(/node_modules[\\/]/).pop() ?? '';
  return tail.match(/^((?:@[^\\/]+[\\/])?[^\\/]+)/)?.[1]?.replace(/\\/g, '/');
};

/** App modules only a dynamic import reaches: the boot-path groups skip them, and they load in lazy chunks. */
const ON_DEMAND_APP =
  /[\\/]src[\\/]modules[\\/](common[\\/](blocknote|description|uploader|yjs)[\\/]|common[\\/]gleap-support|common[\\/]contact-form[\\/]contact-form-map|common[\\/]form-fields[\\/]blocknote|attachment[\\/](render[\\/]|offline[\\/]upload-service)|auth[\\/]unsaved-edits-dialog|[\w-]+[\\/]on-demand[\\/])/;

/** Modules under yjs/ and description/ that boot-time code reads; each loads Yjs or BlockNote only on demand. */
const YJS_REGISTRY =
  /[\\/]common[\\/](description[\\/]yjs-owned-fields|yjs[\\/](yjs-store|yjs-tab-channel|storage-warning|parked-notices-on-boot))\./;

/** Docs modules boot-time code reads; the rest stay out of `m-docs`, keeping shiki and orama off the boot path. */
const DOCS_BOOT = /[\\/]src[\\/]modules[\\/]docs[\\/](docs-module|query|search-params-schemas)\./;

const frontendUrl = new URL(appConfig.frontendUrl);

const repoRoot = path.resolve(import.meta.dirname, '..');

// Relative links in repo docs open the target's docs wrapper page, or the file on GitHub when no wrapper imports it.
const repoDocRoutes = repoDocRouteMap(path.resolve(import.meta.dirname, 'src/content/docs'), repoRoot);
const repoLinks = { repoRoot, repoUrl: appConfig.repositoryUrl ?? '', docRoutes: repoDocRoutes };

// Link previews cache an image by URL: the content hash gives a re-shot thumbnail a new URL.
const thumbnailHash = createHash('sha256')
  .update(readFileSync(path.resolve(import.meta.dirname, 'public/thumbnail.jpg')))
  .digest('hex');
const thumbnailUrl = new URL(`/thumbnail.jpg?v=${thumbnailHash.slice(0, 8)}`, frontendUrl).href;

const tagline = (() => {
  const read = (file: string) => JSON.parse(readFileSync(path.resolve(repoRoot, `shared/locales/en/${file}.json`), 'utf8'));
  return { ...read('common'), ...read('common.app') }['tagline.text'];
})();

// Tunnel mode: frontendUrl is the public ngrok origin (no port); Vite still listens locally.
const devPort = frontendDevPort();
const isTunneled = frontendUrl.hostname !== 'localhost';

// Reports the same release as the images: the builder's `RELEASE_SHA`, else the checkout's commit, else 'unknown'.
const releaseSha = process.env.RELEASE_SHA || checkoutRelease();

/** Proxies RFC 8414 and RFC 9728 metadata to its service's path, where production's Caddy redirects it too. */
const metadataProxy = (name: 'oauth-authorization-server' | 'oauth-protected-resource', prefix: string, port: number) => {
  const location = `/.well-known/${name}`;
  return { [`${location}${prefix}`]: { target: `http://localhost:${port}`, rewrite: (url: string) => `${url.slice(location.length)}${location}` } };
};

const appWorkerProxies = Object.fromEntries(
  typedEntries(appBackendServicePaths).map(([slug, prefix]) => {
    const { port }: AppServiceConfig = appConfig.services[slug];
    return [prefix, { target: `http://localhost:${port}` }] as const;
  }),
);

const viteConfig = {
  logLevel: isDev ? 'info' : 'warn',
  // Vite refuses a second dev server on a live cache folder: a stack at a `DEV_PORT_OFFSET` gets a folder per offset.
  ...(appConfig.devPortOffset ? { cacheDir: path.resolve(import.meta.dirname, `node_modules/.vite-${appConfig.devPortOffset}`) } : {}),
  server: {
    host: process.env.DEV_HOST || '127.0.0.1',
    port: devPort,
    strictPort: true,
    // Same origin in development: each service serves under its own prefix and needs no path rewrite.
    proxy: {
      [servicePaths.backend]: {
        target: `http://localhost:${appConfig.services.backend.port}`,
        // A stream cut off by a stopping API closes without ending, and the proxy would keep its browser side open.
        configure: (proxy) => {
          proxy.on('proxyRes', (proxyRes, _req, res) => {
            proxyRes.on('close', () => {
              if (!proxyRes.complete) res.destroy();
            });
          });
        },
      },
      // Production's Caddy redirects a share link to the same path under the API's links.
      [shareLinkPath]: { target: `http://localhost:${appConfig.services.backend.port}`, rewrite: (path) => `${servicePaths.backend}/links${path}` },
      [servicePaths.yjs]: { target: `ws://localhost:${appConfig.services.yjs.port}`, ws: true },
      [servicePaths.mcp]: { target: `http://localhost:${appConfig.services.mcp.port}` },
      [servicePaths.oauth]: { target: `http://localhost:${appConfig.services.oauth.port}` },
      ...appWorkerProxies,
      ...metadataProxy('oauth-authorization-server', servicePaths.oauth, appConfig.services.oauth.port),
      ...metadataProxy('oauth-protected-resource', servicePaths.backend, appConfig.services.backend.port),
      ...metadataProxy('oauth-protected-resource', servicePaths.mcp, appConfig.services.mcp.port),
    },
    // Behind a tunnel, browser errors come from any visitor: Vite forwards none to the terminal.
    ...(isTunneled
      ? { allowedHosts: [frontendUrl.hostname], hmr: { protocol: 'wss', host: frontendUrl.hostname, clientPort: 443 }, forwardConsole: false }
      : {}),
    // The SDK generator churns temp files in `sdk/src`, and `.claude` holds agent worktrees the watcher would stall on.
    watch: { ignored: ['**/backend/**', '**/sdk/src/**', `${repoRoot}/.claude/**`] },
    warmup: { clientFiles: ['./src/main.tsx'] },
    // Vite's default, the workspace root, serves any checkout file to whoever reaches the server, a tunnel included.
    fs: { allow: [import.meta.dirname, ...['shared', 'sdk', 'node_modules'].map((dir) => path.join(repoRoot, dir))] },
  },
  preview: { port: devPort },
  build: {
    rollupOptions: {
      // The minifier drops console.debug calls along with other unused pure code.
      treeshake: { manualPureFunctions: ['console.debug'] },
      output: {
        // Rolldown ignores `manualChunks` when `codeSplitting` is set, so all grouping lives here
        codeSplitting: {
          minSize: 50 * 1024,
          groups: [
            // Order matters: a group also captures its matches' dependencies before any later group can claim them.

            // One chunk per grammar, dependencies excluded: a code block loads only its own language.
            {
              name: (id: string) => {
                const m = id.match(/node_modules[\\/]@shikijs[\\/]langs-precompiled[\\/]dist[\\/]([\w.+-]+?)\.m?js$/);
                if (!m || m[1] === 'index') return null;
                return `grammars-${m[1].replace(/[^\w-]/g, '-')}`;
              },
              includeDependenciesRecursively: false,
              // The inherited top-level `minSize` would leave the small grammars to the backstop's package chunk.
              minSize: 0,
            },
            // Merge all lucide icon modules into one shared chunk to keep request count low
            { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/ },
            // The groups below set `minSize: 0`: the inherited top-level `minSize` would drop any group under 50 KB.
            // Base UI and the Floating UI parts it uses; BlockNote's `@floating-ui/react` stays with the editor.
            { name: 'base-ui', test: /node_modules[\\/](@base-ui[\\/]|@floating-ui[\\/](core|dom|react-dom|utils)[\\/])/, minSize: 0 },
            { name: 'tanstack', test: /node_modules[\\/]@tanstack[\\/]/, minSize: 0 },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, minSize: 0 },
            // `lib/zod-config.ts` joins this chunk to run its `jitless` call before any chunk builds a schema.
            { name: 'zod', test: /node_modules[\\/]zod[\\/]|src[\\/]lib[\\/]zod-config\.ts$/, minSize: 0 },
            { name: 'motion', test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/, minSize: 0 },
            { name: 'forms', test: /node_modules[\\/](react-hook-form|@hookform)[\\/]/, minSize: 0 },
            // Tracing initialises during boot, so it is on the boot path by design.
            { name: 'otel', test: /node_modules[\\/]@opentelemetry[\\/]/, minSize: 0 },
            // The monitoring SDK starts first at boot.
            { name: 'monitoring', test: /node_modules[\\/]@sentry[\\/]/, minSize: 0 },
            // Tiny libraries already on the boot path: one chunk costs no laziness and saves a request per library.
            {
              name: 'vendor',
              test: /node_modules[\\/](zustand|clsx|cnfast|nanoid|uuidv7|dobajs|qrcode\.react|class-variance-authority|embla-carousel[\w-]*|@atlaskit[\\/]pragmatic-drag-and-drop[\w-]*|@simplewebauthn[\\/]browser|@mdx-js[\\/]react|use-sync-external-store|react-error-boundary|slugify|react-i18next|i18next[\w-]*|@babel[\\/]runtime)[\\/]/,
              minSize: 0,
            },
            {
              // Runs before the feature groups: a shared package in a feature chunk would load the feature at boot.
              name: (id: string) => {
                const pkg = packageOf(id);
                return pkg ? `v-${pkg.replace(/[^\w-]/g, '-')}` : null;
              },
              test: (id: string) => {
                const pkg = packageOf(id);
                return Boolean(pkg) && !FEATURE_LIBS.some(([, packages]) => packages.test(pkg as string));
              },
              minSize: 0,
            },
            // Feature libraries go last: every package they share with boot-time code is claimed already.
            ...FEATURE_LIBS.map(([name, packages]) => ({
              name,
              test: (id: string) => {
                const pkg = packageOf(id);
                return Boolean(pkg) && packages.test(pkg as string);
              },
              minSize: 0,
            })),

            // `blocknote-schema-configs.ts` imports @blocknote/core and is left for the editor groups to capture.
            { name: 'shared-config', test: (id: string) => /[\\/]shared[\\/]/.test(id) && !/blocknote-schema-configs/.test(id), minSize: 0 },
            { name: 'sdk-gen', test: /[\\/]sdk[\\/]gen[\\/]/, minSize: 0 },
            // `shared/` is excluded: its paths match this shape too.
            {
              name: 'app-core',
              test: (id: string) =>
                (/[\\/]src[\\/](hooks|utils|lib|query)[\\/]|[\\/]src[\\/]modules[\\/]ui[\\/]/.test(id) || YJS_REGISTRY.test(id)) &&
                !/[\\/]shared[\\/]/.test(id),
              minSize: 0,
            },
            {
              // Attachment modules boot-time code reads; `upload-service` stays out: it imports @uppy/core.
              name: 'attachment-core',
              test: (id: string) =>
                /[\\/]src[\\/]modules[\\/]attachment[\\/](query|file-placeholder|search-params-schemas)/.test(id) ||
                (/[\\/]src[\\/]modules[\\/]attachment[\\/]offline[\\/]/.test(id) && !ON_DEMAND_APP.test(id)) ||
                /[\\/]src[\\/]modules[\\/]attachment[\\/]helpers[\\/]persist-attachments/.test(id),
              minSize: 0,
            },
            {
              // The on-demand wrappers stay out: their feature libraries would follow them into this boot chunk.
              name: 'common',
              test: (id: string) => /[\\/]src[\\/]modules[\\/]common[\\/]/.test(id) && !ON_DEMAND_APP.test(id),
              minSize: 0,
            },
            // Route shims are thin glue; route components stay in their module chunks
            { name: 'routes', test: /[\\/]src[\\/]routes[\\/]/, minSize: 0 },
            {
              // One chunk per remaining feature module folder, keeping feature-level laziness
              name: (id: string) => {
                // Left for the groups below: the `m-common` and `m-attachment` chunks are on the boot path.
                if (ON_DEMAND_APP.test(id)) return null;
                const m = id.match(/[\\/]src[\\/]modules[\\/]([\w-]+)[\\/]/);
                if (m?.[1] === 'docs' && !DOCS_BOOT.test(id)) return null;
                return m ? `m-${m[1]}` : null;
              },
              minSize: 0,
            },
            {
              // Precedes the on-demand group: the sign-out check reads these helpers and must not load the editor.
              name: 'yjs-app',
              test: /[\\/]common[\\/]yjs[\\/](ydoc-label|yjs-connections|yjs-http|query|unsaveable-notices)\./,
              minSize: 0,
            },
            {
              // Precedes the on-demand group: the upload service reads these helpers and must not load the editor.
              name: 'uploader-core',
              test: /[\\/]common[\\/]uploader[\\/](types|helpers[\\/]fresh-assembly-options)\./,
              minSize: 0,
            },
            {
              // Claimed last: these modules import the UI primitives, the query layer and the attachment helpers.
              name: (id: string) => {
                if (!ON_DEMAND_APP.test(id)) return null;
                if (/[\\/]attachment[\\/]render[\\/]/.test(id)) return 'attachment-render';
                // Not with the uploader UI, which imports the editor statically: this service must not load the editor.
                if (/[\\/]attachment[\\/]offline[\\/]upload-service/.test(id)) return 'upload-service';
                if (/[\\/]common[\\/]uploader[\\/]/.test(id)) return 'uploader';
                if (/[\\/]common[\\/]gleap-support/.test(id)) return 'gleap-support';
                if (/[\\/]common[\\/]contact-form[\\/]/.test(id)) return 'contact-map';
                if (/[\\/]auth[\\/]unsaved-edits-dialog/.test(id)) return 'unsaved-edits';
                // Left to Rolldown's own split: a module's on-demand/ folder forms one lazy chunk per dynamic import
                if (/[\\/]on-demand[\\/]/.test(id)) return null;
                return 'editor-app';
              },
              minSize: 0,
            },
          ],
        },
      },
    },
    // Source maps are public by choice for an open-source frontend; a closed-source app sets 'hidden'.
    sourcemap: !isDev,
    manifest: true,
    minify: isDev ? false : 'oxc',
  },
  // Excluding `sdk` picks up a regenerated SDK without a restart; `react-scan` loads only on demand.
  // The scan cannot follow `virtual:serwist`: unlisted, `@serwist/window` is found mid-load and Vite reloads the page.
  optimizeDeps: { include: ['@serwist/window'], exclude: ['sdk', 'react-scan'] },
  clearScreen: false,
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
    tanstackRouter(routerOptions),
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
        remarkPlugins: [remarkFrontmatter, remarkGfm, remarkStripRepoDocH1, [remarkLinkRepoPaths, repoLinks]],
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
    docsEditor(),
    // Must run before `react()`; the template has no `*.svg?react` import, but apps do.
    svgr({ include: '**/*.svg?react' }),
    // Docs bodies are Fast Refresh boundaries; `compiler` loads oxc-transform-react, which nothing imports by name.
    // A function that must stay uncompiled states `'use no memo'` with its reason above the directive.
    react({ include: /\.(mdx?|[jt]sx?)$/, compiler: { panicThreshold: 'all_errors' } }),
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
    indexHtml({
      title: appConfig.name,
      description: appConfig.description,
      keywords: appConfig.keywords,
      author: appConfig.company.name,
      url: appConfig.frontendUrl,
      apiUrl: appConfig.apiUrl,
      thumbnailUrl,
      thumbnailAlt: `${appConfig.name}: ${tagline}`,
    }),
    // Debug ids let an event name each frame's map; maps upload only with a token and `SENTRY_URL`, to that URL alone.
    ...(isDev || isStorybook
      ? []
      : sentryVitePlugin({
          telemetry: false,
          release: { name: releaseSha, inject: false, create: false, finalize: false, setCommits: false },
          sourcemaps: { injectDebugIds: true, upload: !!(process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_URL) },
        })),
    ...(isAnalyze ? [visualizer({ filename: 'stats/bundle.html', template: 'treemap', gzipSize: true, brotliSize: true }) as Plugin] : []),
    ...(isStorybook ? [] : [precompress()]),
  ],
  resolve: {
    // Repo docs outside this package resolve their JSX runtime and MDX provider to the frontend's copies.
    dedupe: ['yjs', 'react', 'react-dom', '@mdx-js/react'],
    alias: {
      '#json': path.resolve(import.meta.dirname, '../shared/json'),
      '~': path.resolve(import.meta.dirname, './src'),
      // pdf.js refuses a worker of another version: the worker comes from the pdfjs-dist copy react-pdf pins.
      '#pdfjs': path.dirname(createRequire(createRequire(import.meta.url).resolve('react-pdf')).resolve('pdfjs-dist/package.json')),
    },
  },
  define: {
    // The browser re-evaluates `app-config.ts` from these keys; `NODE_ENV` alone would bake in production.
    // The browser cannot derive the dev port offset from the checkout: it is passed resolved.
    'process.env': {
      ...Object.fromEntries(
        ['NODE_ENV', 'APP_MODE', originEnvName].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]),
      ),
      ...(appConfig.devPortOffset ? { DEV_PORT_OFFSET: String(appConfig.devPortOffset) } : {}),
    },
    __BACKEND_URL__: JSON.stringify(appConfig.apiUrl),
    // The service worker serves this origin alone and leaves any other host it finds itself on.
    __FRONTEND_URL__: JSON.stringify(appConfig.frontendUrl),
    __APP_MODE__: JSON.stringify(appConfig.mode),
    __APP_VERSION__: JSON.stringify(releaseSha),
    __PKG_VERSION__: JSON.stringify(rootPkg.version),
    // Only the service worker reads it: a waiting worker tells the reload prompt the releases it brings.
    __RELEASES__: JSON.stringify(changelogReleases(path.resolve(import.meta.dirname, 'src/content/docs'))),
    // A literal lets Rolldown fold the devtools branch away, keeping the react-scan chunk out of production.
    __DEV_TOOLS__: JSON.stringify(appConfig.mode !== 'production'),
  },
} satisfies UserConfig;

if (appConfig.has.pwa && !isStorybook) {
  viteConfig.plugins?.push(
    {
      name: 'web-manifest',
      apply: 'build',
      generateBundle() {
        const manifest = {
          name: appConfig.name,
          short_name: appConfig.name,
          description: appConfig.description,
          start_url: '/',
          display: 'standalone',
          background_color: brand.appIconGround,
          // A manifest holds one color for both modes: the light background, matching Themer's theme-color meta.
          theme_color: '#ffffff',
          lang: 'en',
          scope: '/',
          icons: brand.manifestIcons,
          ...(appConfig.shareTarget && { share_target: { ...appConfig.shareTarget, method: 'POST', enctype: 'multipart/form-data' } }),
        };
        this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: `${JSON.stringify(manifest)}\n` });
      },
      transformIndexHtml: () => [{ tag: 'link', attrs: { rel: 'manifest', href: '/manifest.webmanifest' }, injectTo: 'head' }],
    },
    ...serwist({
      swSrc: 'src/lib/sw.ts',
      swDest: 'sw.js',
      globDirectory: path.resolve(import.meta.dirname, 'dist'),
      // `mjs` holds the pdf.js worker, which renders a stored PDF attachment offline.
      globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,woff2,webmanifest}'],
      // `gleap-*` and `maps-*` need the network; a font's Latin Extended file loads only for a page using its glyphs.
      // The `grammars-*` chunks stay precached: code blocks highlight offline.
      globIgnores: ['**/gleap-*.js', '**/maps-*.{js,css}', '**/static/common/flags/**/*', '**/static/ui/*-latin-ext-*'],
      maximumFileSizeToCacheInBytes: 100 * 1024 * 1024,
    }),
  );
}

// In tunnel mode ngrok terminates TLS and forwards plain HTTP: Vite serves HTTPS only on localhost.
if (frontendUrl.protocol === 'https:' && !isTunneled) {
  viteConfig.plugins?.push(basicSsl());
}

export default defineConfig(viteConfig);
