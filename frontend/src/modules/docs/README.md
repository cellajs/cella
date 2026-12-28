<!-- review:unreviewed -->
# Documentation module

Documentation pages live in `frontend/src/content/docs` as Markdown or MDX. A file's path relative to that directory is its slug; an `index` file represents its directory and parents nested pages. The root `index.mdx` supplies landing-page and sidebar configuration, not a regular docs page.

`modules/page/docs-schema.ts` defines the frontmatter of a page and of the root index; the Vite build parses both, and a malformed page fails the build. `modules/page/docs-pages.ts` builds the page tree from `virtual:docs-frontmatter`. For the build pipeline, see [frontend/vite/README.md](../../../vite/README.md).

Search loads lazily in two stages: the dialog shell loads with the docs UI, while Orama and `virtual:docs-search-sections` load on the first search. The browser indexes raw page sections locally and combines them with API operation and schema records from the API reference's React Query cache. When the API corpus is unavailable, search degrades to docs-page results and adds API records once loaded.
