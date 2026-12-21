<!-- review:reviewed by:flipvanhaaren (2026-12-14, 5c121dc3) -->
# Frontend Vite plugins

The Vite setup treats documentation as content rather than application source. Markdown and MDX files under `src/content/docs` compile into lazy React page chunks. Thin MDX wrapper pages can import repository Markdown files directly so canonical engineering docs appear without duplication.

## Docs pipeline

`docs-frontmatter.ts` generates three virtual modules without importing page components:

- `virtual:docs-frontmatter`: page metadata and headings for navigation.
- `virtual:docs-search-sections`: bounded plaintext sections loaded lazily by search.
- `virtual:docs-sizes`: per-page character and word counts loaded by the pages table.

Heading extraction must match the MDX `rehype-slug` config in `vite.config.ts`, including its `spy-` prefix and per-file GitHub slugger state.

Wrapper pages combine their frontmatter with imported repository docs. `git-updated-at.ts` resolves `updatedAt` as the newest of the frontmatter stamp and Git commit dates of both wrapper and imported files (an editor stamp applies until a later commit overtakes it, with filesystem mtime as fallback). `repoDocRouteMap` derives routes for imported repository docs from wrapper imports, preventing stale routes when pages move.

`changelog-releases.ts` parses release versions and dates from the imported changelog and stamps the shipped build with the build date (release PR headings carry the PR open date). The service worker embeds this list, and a waiting service worker reports its release to the reload prompt from it.

`llms-txt.ts` emits `llms.txt` and a Markdown copy of each docs page from the same directory walk, served in dev and written to production builds for crawlers. `remark-link-repo-paths.ts` converts inline repo paths and relative links in imported docs into GitHub links after validating each target against the repository root; content-root pages keep app routes.

Development builds add `docs-editor.ts` so the pages table can rewrite frontmatter and move files under `src/content/docs` (moving a file changes its parent because directory structure defines hierarchy). Production builds and tunnelled dev servers omit editing endpoints; setting `DEV_HOST` allows remote viewing without editing.

With `VITE_PAGE_EDITOR=true` in `frontend/.env`, dev mode enables `@cellajs/cli`'s in-page editor: hold ⌥ (Alt) and click a paragraph, heading, list, or table cell to edit inline. Blurring writes changes back to the source file (docs page or imported repo doc). The generated changelog is read-only.

The frontmatter watcher rebuilds virtual indexes after each write and pushes updated indexes and sizes to the open app, refreshing the table, sidebar, and page in place. Editing the root `index.mdx` triggers a full reload because its docs config loads once at startup.

## Locales and compiler

`locales-plugin.ts` runs outside the docs pipeline: on startup and build it writes `shared/locales/resources.gen.d.ts` from English strings, and in dev it writes the merged locale cache read by i18n Ally ([shared/locales/README.md](../../shared/locales/README.md)). `write-locale-types.ts` generates the same types without Vite for install and typecheck because the file is gitignored. The app lazy-loads locales as modules (`src/lib/i18n-locales.ts`). Additional languages ship as hashed chunks precached by the service worker.

The React Compiler runs natively via `react({ compiler })` and `oxc-transform-react` with `panicThreshold: 'all_errors'` (`vite.config.ts`). Any component or hook that fails compilation breaks the dev transform and build with the compiler's error rather than running unmemoized. Coverage includes every module `react()` processes, including TanStack Router split route code.

Functions that must remain uncompiled start with `'use no memo'` and a comment above it explaining why. An inline build plugin fails the build if zero modules compiled, catching misconfigured includes or compiler options.

## Dev server and builds

The dev server warms up `src/main.tsx`'s static import graph at startup (`server.warmup`). The first page load after `pnpm dev` arrives with those modules already transformed. `@serwist/window` is pinned in `optimizeDeps.include` because only `virtual:serwist` imports it; Vite's dependency scan cannot traverse virtual modules and would otherwise re-bundle mid-load and reload the browser tab.

`BUNDLED_DEV=true pnpm dev` runs Vite's experimental bundled dev mode, loading dozens of bundled files on cold start instead of hundreds of modules while preserving HMR. The first browser tab reloads once when the initial bundle finishes.

`code-splitting.ts` defines the startup chunk layout (core library chunks plus the app chunk). Rolldown splits remaining code along dynamic imports so heavy features (editor, PDF, maps) load only on pages that use them. Startup modules must reach feature libraries through dynamic imports to avoid pulling them into initial bundles.

Additional build plugins:

- `index-html.ts`: interpolates `<%= key %>` placeholders in `index.html` from `appConfig`.
- `web-manifest.ts`: generates the install manifest from `appConfig` and brand assets.
- `precompress.ts`: writes Brotli copies alongside build assets for direct serving on deploy.
- `sdk-static.ts`: serves and emits `/static/` API docs assets (`openapi.json`, `zod.gen.ts`, `types.gen.ts` from `sdk/gen`, plus derived `docs.gen/`).
