<!-- review:reviewed by:flipvanhaaren (2026-12-17, c008fe83) -->
# Quickstart

This page explains how to create, run, test, and customize a new Cella web app.

## Create

Use [create-cella](https://github.com/cellajs/create-cella) to scaffold a new app with a git repository and the `cella` upstream remote configured for upgrades. Requirements: Docker, Node.js 26, and [pnpm 11](https://pnpm.io/installation). Recommended: [GitHub CLI](https://cli.github.com/).

```bash
pnpm create @cellajs/cella my-app
```

## Run

```bash
pnpm install
pnpm seed       # start postgres, migrate, seed test data
pnpm dev
```

The app opens at http://localhost:3000 (each git worktree gets distinct ports). Sign in with a magic link as the seeded system admin (`ADMIN_EMAIL` in `.env`); in development, the link prints to the console.

The system panel requires a passkey or authenticator app. Configure them once in account settings, then run `pnpm --filter backend admin-factors:export` and copy the two `DEV_ADMIN_*` lines into `.env`. They persist across reseeds and work across every local app.

Commit the regenerated SDK files after your first `pnpm check`. Your app starts from the template's migrations; run `pnpm generate` whenever your database schema changes.

Seeded attachments load from a shared public development bucket; S3 and Transloadit API keys are only needed to upload files. `pnpm dev` starts every service enabled in `appConfig.services`.

## Check and test

```bash
pnpm check    # regenerate OpenAPI spec and SDK, type-check, format
pnpm test     # run Vitest suites (excluding Storybook UI stories)
pnpm story    # start interactive Storybook
pnpm offline  # build frontend with service worker and serve via Vite preview
```

See [Testing](./TESTING.md) for test suites, rules, and Storybook browser tests.

## Customize

1. Set your app identity in `shared/config/config.default.ts` and brand assets (colors, fonts, mark, name) in `brand/`, then run `pnpm cella brand`. Additional UI colors go in `frontend/src/styling/tailwind.app.css`.
2. Model entities in `shared/config/hierarchy-config.ts` and permissions in `shared/config/permissions-config.ts` (the `add-entity` agent skill can guide you).
3. Update the root `package.json` and add feature secrets (such as email provider API keys) to `.env`.
4. Replace or remove the template docs in [frontend/src/content/docs](../../frontend/src/content/docs).
5. Start building. Contributions are welcome via [GitHub issues and PRs](https://github.com/cellajs/cella).

## Cella CLI

```bash
pnpm cella       # pull upstream template updates and alignments
pnpm cella infra # install and deploy the full stack on Scaleway
pnpm cella bench # run load tests against the dev stack
```

Upstream updates never overwrite app-owned files and include alignments for breaking changes ([@cellajs/cli](https://github.com/cellajs/cella-cli#readme)). See [Infra CLI](../infra/README.md), [Fresh installation](./deployment/FRESH_INSTALLATION.md), and [Bench guide](../../backend/bench/README.md).
