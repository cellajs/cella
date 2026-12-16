---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: docs/page/sync-engine, docs/page/interoperability, docs/page/observability, docs/page/jobs
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, a4a0430a) -->

# Sync engine, Interoperability, Observability and Jobs docs move under Architecture

An app that keeps template docs wrappers in `frontend/src/content/docs` moves `architecture.mdx` to
`architecture/index.mdx` and the `sync-engine/` and `interoperability/` folders and `observability.mdx` and `jobs.mdx`
into `architecture/`. App links to `/docs/page/sync-engine`, `/docs/page/interoperability`, `/docs/page/observability`
and `/docs/page/jobs`, and the pages below them, gain the `architecture/` prefix.

## What & why

The docs sidebar listed six top-level groups. Sync engine, Interoperability, Observability and Jobs now sit under
Architecture, beside Security and Guides at the top. The template's about page links to
`/docs/page/architecture/interoperability`, which an app whose wrappers stay put does not have.

## Blast radius

Apps that keep these template wrappers. `frontend/src/content` is app-owned, so the moves never arrive by upgrade and
nothing fails: the about page's Interoperability link 404s. No database, lens or cache change.

## Run

No script: manual.

## Manual steps

1. In `frontend/src/content/docs`, run the moves below for each wrapper the app keeps and skip the ones it removed.
2. In every moved wrapper, add one `../` to the import path: each moved down a folder.
3. Set `order` in `architecture/sync-engine/index.mdx` to 1, `architecture/interoperability/index.mdx` to 2, `architecture/observability.mdx` to 3 and `architecture/jobs.mdx` to 4.
4. Point the link in `security/index.mdx`, and app links to the moved pages, at their `/docs/page/architecture/` paths.

```sh
mkdir -p architecture
git mv architecture.mdx architecture/index.mdx
git mv sync-engine architecture/sync-engine
git mv interoperability architecture/interoperability
git mv observability.mdx architecture/observability.mdx
git mv jobs.mdx architecture/jobs.mdx
```

## Verify

```sh
pnpm --filter frontend exec vitest run src/content/docs
pnpm check
```

Then open `/about` and follow its Interoperability link: it opens the page, not a 404. The docs sidebar shows Sync
engine, Interoperability, Observability and Jobs when Architecture expands.
