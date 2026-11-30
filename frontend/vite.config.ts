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
import { type AppServiceConfig, appConfig, appWorkerPaths, originEnvName, servicePaths, typedEntries } from '../shared/index.ts';
import { shareLinkPath } from '../shared/src/share-link.ts';
import { checkoutRelease } from '../shared/src/utils/checkout-release.ts';
import { frontendDevPort } from '../shared/src/utils/tool-ports.ts';
import { codeTheme } from './src/utils/code-theme.ts';
import { docsEditor } from './vite/docs-editor.ts';
import { docsFrontmatter, repoDocRouteMap } from './vite/docs-frontmatter.ts';
import { indexHtml } from './vite/index-html.ts';
import { localesPlugin } from './vite/locales-plugin.ts';
import { precompress } from './vite/precompress.ts';
import { remarkLinkRepoPaths, remarkStripRepoDocH1 } from './vite/remark-link-repo-paths.ts';
import { routerOptions } from './vite/router-options.ts';
import { sdkStatic } from './vite/sdk-static.ts';

const isStorybook = process.env.STORYBOOK === 'true';
// `pnpm deps:bundle:analyze` sets this to emit a per-module treemap next to the build.
const isAnalyze = process.env.ANALYZE === 'true';
const isDev = appConfig.mode === 'development';

/**
 * Libraries only a dynamic import reaches, each with the chunk it is routed to. Chunk grouping reads
 * this twice: the per-package backstop excludes them so it cannot claim one, and the groups after it
 * claim them last. Adding a library here is all that is needed for both; naming it in only one place
 * is what puts it on the boot path. The `pnpm deps:bundle:analyze` treemap shows the result.
 */
const FEATURE_LIBS: [name: string, packages: RegExp][] = [
  ['editor', /^(@blocknote|@tiptap|@handlewithcare|prosemirror-[\w-]+|yjs|y-protocols|y-prosemirror|lib0)/],
  ['pdf', /^(pdfjs-dist|react-pdf|jspdf[\w.-]*)$/],
  ['media', /^(media-chrome|player\.style)$/],
  ['gleap', /^gleap$/],
  ['react-scan', /^react-scan$/],
  ['maps', /^maplibre-gl$/],
  ['uppy', /^(@uppy|@transloadit)/],
];

/** The npm package a module id belongs to, or undefined outside node_modules. */
const packageOf = (id: string) => {
  if (!id.includes('node_modules')) return undefined;
  const tail = id.split(/node_modules[\\/]/).pop() ?? '';
  return tail.match(/^((?:@[^\\/]+[\\/])?[^\\/]+)/)?.[1]?.replace(/\\/g, '/');
};

/**
 * App modules only a dynamic import reaches, a module's own `on-demand/` folder among them. Excluded from the boot-path
 * groups that would otherwise match them by folder. The on-demand group claims them last: each forms its own lazy chunk.
 */
const ON_DEMAND_APP =
  /[\\/]src[\\/]modules[\\/](common[\\/](blocknote|description|uploader|yjs)[\\/]|common[\\/]gleap-support|common[\\/]contact-form[\\/]contact-form-map|common[\\/]form-fields[\\/]blocknote|attachment[\\/](render[\\/]|offline[\\/]upload-service)|auth[\\/]unsaved-edits-dialog|[\w-]+[\\/]on-demand[\\/])/;

/**
 * Plain modules under yjs/ and description/ that boot-time code reads: the Yjs field registry (the cache), the document
 * store, its tab channel and storage warning (teardown, eviction, the sign-out list), and the parked-edits check the app
 * layout mounts. The boot path stays free of the editor chunk: each loads Yjs or BlockNote only on demand.
 */
const YJS_REGISTRY =
  /[\\/]common[\\/](description[\\/]yjs-owned-fields|yjs[\\/](yjs-store|yjs-tab-channel|storage-warning|parked-notices-on-boot))\./;

/**
 * The docs modules boot-time code reads: the module registration, the query registry and the search params. Every
 * other docs module loads through a lazy route or the search and is left out of the `m-docs` boot chunk, so the code
 * viewer's shiki and the search engine's orama load with the pages that use them.
 */
const DOCS_BOOT = /[\\/]src[\\/]modules[\\/]docs[\\/](docs-module|query|search-params-schemas)\./;

const frontendUrl = new URL(appConfig.frontendUrl);

const repoRoot = path.resolve(import.meta.dirname, '..');

// Imported repository docs use relative links so they also work on GitHub and in editors. When a
// target has a docs wrapper, navigation stays inside the site; other repo paths still point to GitHub.
// The map derives from the wrapper pages' own imports, so a moved document cannot leave a stale route.
const repoDocRoutes = repoDocRouteMap(path.resolve(import.meta.dirname, 'src/content/docs'), repoRoot);
const repoLinks = { repoRoot, repoUrl: appConfig.repositoryUrl ?? '', docRoutes: repoDocRoutes };

// Link previews cache an image by its URL. The content hash gives a re-shot thumbnail a new one.
const thumbnailHash = createHash('sha256')
  .update(readFileSync(path.resolve(import.meta.dirname, 'public/thumbnail.jpg')))
  .digest('hex');
const thumbnailUrl = new URL(`/thumbnail.jpg?v=${thumbnailHash.slice(0, 8)}`, frontendUrl).href;

/** The tagline the thumbnail shows, in English: `common.json` with the app's `app.json` over it. */
const tagline = (() => {
  const read = (file: string) => JSON.parse(readFileSync(path.resolve(repoRoot, `shared/locales/en/${file}.json`), 'utf8'));
  return { ...read('common'), ...read('app') }['tagline.text'];
})();

// Tunnel mode: frontendUrl is the public ngrok origin (no port); Vite still listens locally.
const devPort = frontendDevPort();
const isTunneled = frontendUrl.hostname !== 'localhost';

// The release the bundle reports, as the images report it: the builder's RELEASE_SHA, else the checkout's commit, else 'unknown'
const releaseSha = process.env.RELEASE_SHA || checkoutRelease();

/**
 * OAuth metadata asked for at its RFC 8414 or RFC 9728 location (the well-known name before the issuer or resource
 * path), proxied to the path its service publishes it at. Production redirects there (`cella-cli:src/infra/caddy/Caddyfile`).
 */
const metadataProxy = (name: 'oauth-authorization-server' | 'oauth-protected-resource', prefix: string, port: number) => {
  const location = `/.well-known/${name}`;
  return { [`${location}${prefix}`]: { target: `http://localhost:${port}`, rewrite: (url: string) => `${url.slice(location.length)}${location}` } };
};

/** Each app worker's path (`appWorkers`), proxied to its own port as the mcp worker's is. */
const appWorkerProxies = Object.fromEntries(
  typedEntries(appWorkerPaths).map(([slug, prefix]) => {
    const { port }: AppServiceConfig = appConfig.services[slug];
    return [prefix, { target: `http://localhost:${port}` }] as const;
  }),
);

const viteConfig = {
  logLevel: isDev ? 'info' : 'warn',
  // Vite refuses to start a dev server beside a live one on the same cache folder. A stack at a `DEV_PORT_OFFSET` runs
  // beside the checkout's own with a folder per offset.
  ...(appConfig.devPortOffset ? { cacheDir: path.resolve(import.meta.dirname, `node_modules/.vite-${appConfig.devPortOffset}`) } : {}),
  server: {
    // Loopback unless DEV_HOST names an address: `DEV_HOST=0.0.0.0` opens the dev server to other devices.
    host: process.env.DEV_HOST || '127.0.0.1',
    port: devPort,
    strictPort: true,
    // Same-origin development: the dev server is the app origin and proxies the
    // service prefixes to their local ports. Services serve under their own prefix
    // (backend self-mounts /api, yjs strips /yjs), so no path rewrite here.
    proxy: {
      [servicePaths.backend]: {
        target: `http://localhost:${appConfig.services.backend.port}`,
        // The proxy ends the browser's response only when the upstream one ends: a stream cut off by a stopping API closes without
        // ending, so its browser side is destroyed here. A complete response has ended before it closes and is left alone.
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
    // Tunnel mode: ngrok terminates TLS and forwards plain HTTP. Accept the public
    // Host header and point HMR websockets back at the public origin. Vite forwards browser errors to the terminal
    // when it runs under a coding agent. Behind a tunnel they come from any visitor, so forwarding is off.
    ...(isTunneled
      ? { allowedHosts: [frontendUrl.hostname], hmr: { protocol: 'wss', host: frontendUrl.hostname, clientPort: 443 }, forwardConsole: false }
      : {}),
    // sdk/src stays unwatched (the generator churns temp folders and lock files there); a finished write to sdk/gen reloads.
    // This checkout's .claude holds agent worktrees: whole checkouts, whose files the watcher would index and stall on.
    watch: { ignored: ['**/backend/**', '**/sdk/src/**', `${repoRoot}/.claude/**`] },
    // Transforms main.tsx's static import graph at startup, so the first page load after `pnpm dev` does not wait on it.
    warmup: { clientFiles: ['./src/main.tsx'] },
    // The folders the app reads from outside this package; a file it imports, such as a repo doc, is served too. Vite's
    // default, the workspace root, serves any file in the checkout by path to whoever reaches the server, a tunnel included.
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
          minSize: 50 * 1024, // Minimum chunk size of 50 Kb
          groups: [
            // Order is what decides chunking here. A group captures the dependencies of whatever it
            // matches and puts them in its own chunk, and a later group's `test` does not protect a
            // module from that, so the only defence is to claim a package before a heavier group can
            // reach it. Three bands follow, and breaking the order puts a feature library on the
            // boot path.
            //   1. Boot-time third-party code.
            //   2. A backstop claiming every remaining package, one chunk each.
            //   3. Feature libraries last, so they can only capture what nothing else claimed.
            // The app groups after them follow the same rule in the direction dependencies point:
            // foundational first, on-demand last, because the editor imports the UI primitives.

            // One chunk per grammar module, so a code block loads only its own language. Dependencies are
            // not captured: html embeds the javascript and css grammars and imports them from their own chunks, and
            // the regex helper every grammar imports (oniguruma-to-es) is left for the per-package backstop below.
            {
              name: (id: string) => {
                const m = id.match(/node_modules[\\/]@shikijs[\\/]langs-precompiled[\\/]dist[\\/]([\w.+-]+?)\.m?js$/);
                if (!m || m[1] === 'index') return null;
                return `grammars-${m[1].replace(/[^\w-]/g, '-')}`;
              },
              includeDependenciesRecursively: false,
              // The top-level minSize is inherited as the group default and would drop the small grammars and the
              // themes to the per-package backstop, which puts each package in one chunk
              minSize: 0,
            },
            // Merge all lucide icon modules into one shared chunk to keep request count low
            { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/ },
            // Broadly shared vendor packages, one chunk each. Groups get an explicit
            // minSize: 0 because the top-level minSize is inherited as the group default
            // and silently drops groups that accumulate less than it.
            // Base UI and the Floating UI parts it uses; BlockNote's `@floating-ui/react` stays with the editor.
            { name: 'base-ui', test: /node_modules[\\/](@base-ui[\\/]|@floating-ui[\\/](core|dom|react-dom|utils)[\\/])/, minSize: 0 },
            { name: 'tanstack', test: /node_modules[\\/]@tanstack[\\/]/, minSize: 0 },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, minSize: 0 },
            // The app's `lib/zod-config.ts` rides in this chunk so its `jitless` call runs before any chunk builds a schema.
            { name: 'zod', test: /node_modules[\\/]zod[\\/]|src[\\/]lib[\\/]zod-config\.ts$/, minSize: 0 },
            { name: 'motion', test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/, minSize: 0 },
            { name: 'forms', test: /node_modules[\\/](react-hook-form|@hookform)[\\/]/, minSize: 0 },
            // Tracing initialises during boot, so it is on the boot path by design.
            { name: 'otel', test: /node_modules[\\/]@opentelemetry[\\/]/, minSize: 0 },
            // The monitoring SDK starts first at boot; one chunk for its packages.
            { name: 'monitoring', test: /node_modules[\\/]@sentry[\\/]/, minSize: 0 },
            // Curated list of tiny ubiquitous libraries that belong in one shared chunk. Each is on
            // the boot path already; grouping them costs no laziness and saves a request apiece,
            // which the per-package backstop below would otherwise spend on a few hundred bytes.
            {
              name: 'vendor',
              test: /node_modules[\\/](zustand|clsx|cnfast|nanoid|uuidv7|dobajs|qrcode\.react|class-variance-authority|embla-carousel[\w-]*|@atlaskit[\\/]pragmatic-drag-and-drop[\w-]*|@simplewebauthn[\\/]browser|@mdx-js[\\/]react|use-sync-external-store|react-error-boundary|slugify|react-i18next|i18next[\w-]*|@babel[\\/]runtime)[\\/]/,
              minSize: 0,
            },
            {
              // Backstop for every package the groups above do not name, one chunk each, so each
              // keeps the lifecycle of whatever imports it. It runs before the feature libraries so
              // that a shared package cannot be captured into one of them: react-dom landed inside
              // the editor chunk that way, and every module needing React then booted the editor.
              // The feature packages are excluded so the groups below still claim them.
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
            // Feature libraries, each reached only through a dynamic import. Last among the
            // third-party groups: everything they share with boot-time code is already claimed, so
            // capturing dependencies cannot drag anything else in with them.
            ...FEATURE_LIBS.map(([name, packages]) => ({
              name,
              test: (id: string) => {
                const pkg = packageOf(id);
                return Boolean(pkg) && packages.test(pkg as string);
              },
              minSize: 0,
            })),

            // ── App layer, foundational first ────────────────────────────────────────────────────
            // The shared workspace package holds appConfig and is imported from nearly every module.
            // blocknote-schema-configs.ts is the one exception: it imports @blocknote/core, so it is
            // left for the editor groups to capture.
            { name: 'shared-config', test: (id: string) => /[\\/]shared[\\/]/.test(id) && !/blocknote-schema-configs/.test(id), minSize: 0 },
            // The generated SDK client is read by the query registries during boot.
            { name: 'sdk-gen', test: /[\\/]sdk[\\/]gen[\\/]/, minSize: 0 },
            // App-wide primitives loaded on any real screen, plus the Yjs field registry that
            // query/realtime reads. `shared/` is excluded because the path shape matches it too.
            {
              name: 'app-core',
              test: (id: string) =>
                (/[\\/]src[\\/](hooks|utils|lib|query)[\\/]|[\\/]src[\\/]modules[\\/]ui[\\/]/.test(id) || YJS_REGISTRY.test(id)) &&
                !/[\\/]shared[\\/]/.test(id),
              minSize: 0,
            },
            {
              // Attachment modules that boot-time code reads: the query registry, the offline
              // download service, and the small helpers the layout and routes touch. upload-service
              // is excluded because it imports @uppy/core and only a dynamic import reaches it.
              name: 'attachment-core',
              test: (id: string) =>
                /[\\/]src[\\/]modules[\\/]attachment[\\/](query|file-placeholder|search-params-schemas)/.test(id) ||
                (/[\\/]src[\\/]modules[\\/]attachment[\\/]offline[\\/]/.test(id) && !ON_DEMAND_APP.test(id)) ||
                /[\\/]src[\\/]modules[\\/]attachment[\\/]helpers[\\/]persist-attachments/.test(id),
              minSize: 0,
            },
            {
              // Shared app components, minus the wrappers claimed by their own groups below: each
              // statically imports a feature library that would follow them into this boot chunk.
              name: 'common',
              test: (id: string) => /[\\/]src[\\/]modules[\\/]common[\\/]/.test(id) && !ON_DEMAND_APP.test(id),
              minSize: 0,
            },
            // Route shims are thin glue; route components stay in their module chunks
            { name: 'routes', test: /[\\/]src[\\/]routes[\\/]/, minSize: 0 },
            {
              // One chunk per remaining feature module folder, keeping feature-level laziness
              name: (id: string) => {
                // Left for the on-demand group below, so each forms its own lazy chunk; the
                // `m-common` and `m-attachment` chunks are on the boot path.
                if (ON_DEMAND_APP.test(id)) return null;
                const m = id.match(/[\\/]src[\\/]modules[\\/]([\w-]+)[\\/]/);
                if (m?.[1] === 'docs' && !DOCS_BOOT.test(id)) return null;
                return m ? `m-${m[1]}` : null;
              },
              minSize: 0,
            },
            {
              // Yjs helpers with no BlockNote behind them. Claimed before the on-demand group, whose editor
              // modules would otherwise capture them: the sign-out check reads them and must not load the editor.
              name: 'yjs-app',
              test: /[\\/]common[\\/]yjs[\\/](ydoc-label|yjs-connections|yjs-http|query|unsaveable-notices)\./,
              minSize: 0,
            },
            {
              // The uploader helpers the background upload service reads. Claimed before the on-demand group, whose editor
              // file panel imports them too and would capture them, so that starting the service would load the editor.
              name: 'uploader-core',
              test: /[\\/]common[\\/]uploader[\\/](types|helpers[\\/]fresh-assembly-options)\./,
              minSize: 0,
            },
            {
              // ── On-demand app code, last ──────────────────────────────────────────────────────
              // The blocknote wrappers and the form field that renders them, the uploader, the chat widget, the contact
              // map, the sign-out check for unsaved edits, and the attachment renderers behind `lazyNamed`. Claimed after every group
              // above, because they import the UI primitives, the query layer and the attachment
              // helpers, and a group captures what it matches along with its dependencies.
              name: (id: string) => {
                if (!ON_DEMAND_APP.test(id)) return null;
                if (/[\\/]attachment[\\/]render[\\/]/.test(id)) return 'attachment-render';
                // Kept apart from the uploader UI: the UI reaches the editor statically, so sharing
                // a chunk made starting this background service load the editor too.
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
    // Production source maps are public by choice (open-source frontend): they make a minified stack readable.
    // Switch to 'hidden' if the frontend ever closes source.
    sourcemap: !isDev,
    manifest: true,
    minify: isDev ? false : 'oxc',
  },
  // Exclude workspace SDK from pre-bundling so regenerated types are picked up without restart.
  // react-scan is loaded on demand from the debug menu and stays out of the pre-bundle.
  // @serwist/window is imported only through virtual:serwist, which the dependency scan cannot follow: unlisted, the first
  // load after a cache reset finds it at runtime, re-bundles every dependency mid-load and reloads the page.
  optimizeDeps: { include: ['@serwist/window'], exclude: ['sdk', 'react-scan'] },
  clearScreen: false,
  plugins: [
    // The app answers only at `frontendUrl`: the loopback address the server binds is another origin to the API's absolute URLs.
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
    // Generates src/routes/routeTree.gen.ts from file-based routes. Must run before react().
    tanstackRouter(routerOptions),
    // Compile content and repository Markdown to React before the React plugin.
    // Thin MDX pages can therefore import canonical repository docs.
    {
      enforce: 'pre' as const,
      ...mdx({
        // Template docs live under cella/docs/. An app keeps its release-please CHANGELOG.md at the repo root
        // (cella/CHANGELOG.md is template-owned and overwritten on sync), so root-level SHOUTCASE .md compile too.
        include: /\/(src\/content\/docs\/.*\.(md|mdx)|(cella\/)?[A-Z][A-Z_]*\.md|[a-z-]+\/README\.md)$/,
        format: 'detect',
        // Read component overrides (links, headings) from MDXProvider context. A
        // `components` prop does not cross into imported modules, and wrapper pages
        // render imported repo docs (cella/docs/*.md) as their body.
        providerImportSource: '@mdx-js/react',
        remarkPlugins: [
          remarkFrontmatter,
          remarkGfm,
          remarkStripRepoDocH1,
          // Autolink inline code that names a real repo file to its GitHub blob URL.
          [remarkLinkRepoPaths, repoLinks],
        ],
        // Generate GitHub-compatible heading slugs with the scroll-spy's DOM prefix.
        // Keep aligned with frontmatter heading extraction.
        rehypePlugins: [
          [rehypeSlug, { prefix: 'spy-' }],
          // Highlight Markdown at build time with dual GitHub themes selected by CSS variables.
          // No runtime highlighter or CSP/WASM handling is required.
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
    // Build-time frontmatter index of docs pages (virtual:docs-frontmatter), so the
    // docs sidebar/table metadata doesn't statically import the page bodies; also /llms.txt.
    docsFrontmatter({ ...repoLinks, name: appConfig.name, description: appConfig.description, siteUrl: appConfig.frontendUrl }),
    // Dev-only write-back endpoint so the pages table can edit frontmatter and
    // reparent pages by rewriting/moving the md/mdx files (apply: 'serve').
    docsEditor(),
    // `*.svg?react` imports become React components (jsx only, no svgo pass). Must run before react(). Cella has no such
    // import; apps do (projectcampus renders its marketing art this way), so the plugin stays.
    svgr({ include: '**/*.svg?react' }),
    // Docs bodies are Fast Refresh boundaries: a body edit updates in place and stops at its own module.
    // `compiler` loads oxc-transform-react, the native React Compiler; nothing imports that package by name.
    // A compiler bail is a hard error in dev and build alike; a function that must stay uncompiled states 'use no memo'
    // with its reason above the directive.
    react({ include: /\.(mdx?|[jt]sx?)$/, compiler: { panicThreshold: 'all_errors' } }),
    {
      name: 'react-compiler-compiled',
      apply: 'build',
      // A react() include or compiler option that misses the app's files would switch the compiler off without any other signal.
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
    // Generated API docs assets: single source of truth in sdk/gen, served (not bundled) at /static.
    sdkStatic(),
    indexHtml({
      title: appConfig.name,
      description: appConfig.description,
      keywords: appConfig.keywords,
      author: appConfig.company.name,
      url: appConfig.frontendUrl,
      apiUrl: appConfig.backendUrl,
      thumbnailUrl,
      thumbnailAlt: `${appConfig.name}: ${tagline}`,
    }),
    // An event names the map of each frame: a debug id in every bundle and its map, and the registration the monitoring
    // SDK reads (`_sentryDebugIds`). A build given an upload token and a URL uploads its maps to that URL alone.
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
    // react + @mdx-js/react deduped so repo docs outside the frontend package (cella/docs/*.md,
    // package READMEs compiled by the mdx plugin) resolve their jsx runtime and MDX
    // provider imports to the frontend's copies.
    dedupe: ['yjs', 'react', 'react-dom', '@mdx-js/react'],
    alias: {
      '#json': path.resolve(import.meta.dirname, '../shared/json'),
      '~': path.resolve(import.meta.dirname, './src'),
      // react-pdf pins pdfjs-dist exactly and pdf.js refuses a worker of another version, so the worker comes from react-pdf's copy.
      '#pdfjs': path.dirname(createRequire(createRequire(import.meta.url).resolve('react-pdf')).resolve('pdfjs-dist/package.json')),
      // jspdf's optional packages are not installed (ignoredOptionalDependencies); its dynamic imports of them land here.
      canvg: path.resolve(import.meta.dirname, './vite/jspdf-optional-stub.ts'),
      html2canvas: path.resolve(import.meta.dirname, './vite/jspdf-optional-stub.ts'),
    },
  },
  define: {
    // The bundle re-evaluates shared/src/config-builder/app-config.ts in the
    // browser, so mode selection and the origin override it reads must survive
    // into this replacement object; NODE_ENV alone silently rebakes production.
    // The dev port offset is passed as resolved here: the browser cannot derive it from the checkout.
    'process.env': {
      ...Object.fromEntries(
        ['NODE_ENV', 'APP_MODE', originEnvName].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]),
      ),
      ...(appConfig.devPortOffset ? { DEV_PORT_OFFSET: String(appConfig.devPortOffset) } : {}),
    },
    // Injected into lib/sw.ts for the push badge recount and API path exclusions
    __BACKEND_URL__: JSON.stringify(appConfig.backendUrl),
    // Injected into lib/sw.ts, which serves frontendUrl alone and leaves any other host it finds itself on
    __FRONTEND_URL__: JSON.stringify(appConfig.frontendUrl),
    __APP_MODE__: JSON.stringify(appConfig.mode),
    // The release the monitoring SDK reports (lib/monitoring.ts)
    __APP_VERSION__: JSON.stringify(releaseSha),
    // Root release version, shown on the docs landing page and in the info panel
    __PKG_VERSION__: JSON.stringify(rootPkg.version),
    // Devtools gate. A literal, so rolldown folds the branch away and the react-scan
    // chunk leaves the production graph; `appConfig.mode` is a property read it cannot fold.
    __DEV_TOOLS__: JSON.stringify(appConfig.mode !== 'production'),
  },
} satisfies UserConfig;

// PWA: the web app manifest, and the service worker (lib/sw.ts, push delivery and app-badge updates) with the build's
// precache list injected at `self.__SW_MANIFEST`.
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
          background_color: '#ffffff',
          // The light background, as Themer gives the theme-color meta: a manifest holds one color for both modes.
          theme_color: '#ffffff',
          lang: 'en',
          scope: '/',
          icons: [
            { src: '/static/common/icons/favicon-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: '/static/common/icons/favicon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/static/common/icons/icon-512x512.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any' },
            { src: '/static/common/icons/maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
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
      // `gleap-*` (support chat) and `maps-*` (map tiles) need the network to do anything.
      // The `grammars-*` chunks are precached, so code blocks and the docs code view highlight offline.
      // Installs skip each font's Latin Extended file: it loads only for a page that uses its glyphs.
      globIgnores: ['**/gleap-*.js', '**/maps-*.{js,css}', '**/static/common/flags/**/*', '**/static/ui/*-latin-ext-*'],
      maximumFileSizeToCacheInBytes: 100 * 1024 * 1024, // 100MB
    }),
  );
}

// Enable HTTPS only when serving https on localhost directly. Tunnel mode is https at
// the public origin, but ngrok terminates TLS and forwards plain HTTP to Vite.
if (frontendUrl.protocol === 'https:' && !isTunneled) {
  viteConfig.plugins?.push(basicSsl());
}

// https://vitejs.dev/config/
export default defineConfig(viteConfig);
