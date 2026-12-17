<!-- review:reviewed by:flipvanhaaren (2026-12-14, 5c121dc3) -->

# Frontend Vite plugins

The frontend Vite config treats documentation as content, not application source. Markdown and MDX files under `src/content/docs` become lazy React page chunks. Thin MDX pages may import repository pages so canonical engineering docs appear in the app without copying.

`docs-frontmatter.ts` builds three virtual modules without importing page components: `virtual:docs-frontmatter` holds page metadata and headings for navigation; `virtual:docs-search-sections` holds bounded plaintext sections loaded only by search; `virtual:docs-sizes` holds each page's character and word count, loaded only by the pages table. Heading extraction must match the MDX `rehype-slug` config in `vite.config.ts`, including its `spy-` prefix and per-file GitHub slugger state.

Wrapper pages combine their own metadata with imported repository pages. `updatedAt` is the newest of the frontmatter `updatedAt` stamp and the commit dates of the wrapper and imported bodies. A stamp written by the editor counts only until a later commit overtakes it. Filesystem mtime is the fallback for untracked files and repos without usable Git history. `git-updated-at.ts` resolves those dates.

The route map for imported repository pages derives from the wrapper pages' own imports (`repoDocRouteMap`). A moved page cannot leave a stale route.

`changelog-releases.ts` reads the version and date of each release from the changelog the changelog page imports, and dates the release a build ships at the build: a release PR's heading carries the day it was opened. The service worker carries that list, and a waiting worker names its release to the reload prompt from it.

`llms-txt.ts` renders `llms.txt` and a Markdown copy of each page from the same walk, served in dev and emitted in a build for crawlers.

Development builds add `docs-editor.ts`, which lets the pages table rewrite frontmatter and move files under `src/content/docs`. Moving a page changes its parent because the content directory is the hierarchy. Production builds have no editing endpoint, and neither has a dev server behind a tunnel, which serves any visitor. With `DEV_HOST` set, other machines see the docs but cannot edit them.

With `VITE_PAGE_EDITOR=true` in `frontend/.env`, the same plugin serves the in-page editor (`src/modules/page/inline-editor/`): hold ⌥ (Alt) and click a paragraph, heading, list or table cell of a docs page to open it in place. Leaving it writes that block to the file it came from, a page or an imported repository document.

The file is the only stored copy. A save compares the block as it was opened, as it was left and as it is on disk now. Changes to different lines both stay. When both changed the same text, nothing is written and the page shows the two versions to pick from. Every save is read back first and refused when Markdown would not hold the text as typed or when anything else in the file would change.

While a block holds a change, the page holds back Vite's updates and reloads, and they run once it is left. A block without a change closes for them. The editor does not open code blocks, text with images or JSX in it, and the generated changelog.

The frontmatter watcher rebuilds the virtual indexes after each write and sends the new page index and sizes to the open app, which updates the table, the sidebar and the page in place. Only an edit to the root `index.mdx` reloads the app, as the docs config it holds is read once.

`remark-link-repo-paths.ts` links inline repository paths and relative links in imported repository pages to GitHub, validating every target against the repository root first. Content-root pages keep their authored application routes.

`locales-plugin.ts` is separate from the docs pipeline: at every start and build it writes `shared/locales/resources.gen.d.ts`, the English texts as types, and in dev the merged locale cache that i18n Ally reads (`../../shared/locales/README.md`). `write-locale-types.ts` writes the same types without Vite, for the install and the typecheck, since the file is not in git. The app itself bundles and lazy-loads locales as modules (`src/lib/i18n-locales.ts`), so other languages ship as hashed chunks the service worker precaches.

The React Compiler runs natively, through `react({ compiler })` and the `oxc-transform-react` package, with `panicThreshold: 'all_errors'` (`vite.config.ts`): a component or hook it cannot compile fails the dev transform and the build with the compiler's reason, never running unmemoized unseen. It covers every module `react()` includes, route code that TanStack splits off included.

A function that must stay uncompiled states `'use no memo'` as its first statement, with the reason as a comment above the directive. A small inline build plugin still fails when nothing compiled at all. A `react()` include or compiler option that stops reaching the app's files cannot switch the compiler off unnoticed.

The dev server transforms the static import graph of `src/main.tsx` at startup (`server.warmup`), so the first page load after `pnpm dev` finds it done. `@serwist/window` is listed in `optimizeDeps.include` because only `virtual:serwist` imports it, and the dependency scan cannot follow a virtual module: found at runtime, it would re-bundle every dependency mid-load and reload the page.

`BUNDLED_DEV=true pnpm dev` serves the app in Vite's experimental bundled dev mode: a cold start loads a few dozen bundled files in place of hundreds of modules, and a hot update keeps the page as it does unbundled. The first page reloads once, when the first bundle is done.

`code-splitting.ts` names the chunks of the code the entry loads at start-up: a few library chunks and one for the app. Rolldown splits the rest along the dynamic imports that reach it: the editor, PDF and maps load only on a page that uses them. A module the entry imports statically brings its own imports to start-up: start-up code reaches a feature library through a dynamic import.

`index-html.ts` fills the `<%= key %>` placeholders in `index.html` from appConfig, and `web-manifest.ts` emits the install manifest from appConfig and the brand. `precompress.ts` writes a Brotli copy beside each asset of a build for a deploy, which the deploy serves as-is. `sdk-static.ts` serves the API docs files at `/static/` and emits them there in a build: `openapi.json`, `zod.gen.ts` and `types.gen.ts` from `sdk/gen`, and `docs.gen/`, which it derives from that spec.
