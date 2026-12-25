<!-- review:unreviewed -->
# Releases

This page explains how merged work becomes a version, changelog, and production deploy via [Conventional Commits](https://www.conventionalcommits.org) and [release-please](https://github.com/googleapis/release-please).

### TL;DR

Commit messages set the next version and generate the changelog. release-please maintains a release PR with both; merging it tags the release for automatic production deployment. Never bump versions or push release tags manually.

## How it works

1. Merge into `main` with Conventional Commit messages. On `0.x` versions, `fix:` and `feat:` bump the patch version; breaking changes (such as `feat!:`) bump the minor version to signal breaking upgrades to apps.
2. release-please keeps a draft **release PR** open and updates it on every merge with the next version and [Changelog](../CHANGELOG.md).
3. Mark the release PR ready for review to trigger release checks. After merging, the next scheduled run of the main job deploys the release ([Deploys](./DEPLOYMENT.md#deploys)).

## Gating

A broken `main` blocks releases before tagging or deployment. Checks run at three points (never on a draft release PR):

- **Feature PR:** fast checks on push, plus `pnpm test:registry` once ready for review when a service or `shared` changes.
- **Release PR (ready for review):** fast checks and slow suites in [ci.yml](../../.github/workflows/ci.yml), re-run on every merge while ready.
- **Nightly on `main`:** the full test suites.

Two checks compare the migrations with the release production serves, read from its health response (the newest release tag stands in during an outage). An app without a production environment passes both:

- **Every PR:** a squashed history's baseline must replace a folder the live release holds. `pnpm generate -- --squash` checks the same before it deletes a folder.
- **Release PR, app upgrade PR and nightly:** `pnpm migrate:check` gives an empty database the live release's migrations, then migrates it to the checkout. It holds no production rows, so a migration that fails on existing data still passes.

The release PR also fails if its infrastructure description differs from the last apply ([Pull request check](./deployment/MANAGING_DEPLOYMENT.md#pull-request-check)).

## Setup

Releases run through a dedicated GitHub App with exclusive permission to tag.

1. Create a GitHub App with `Contents` and `Pull requests` read/write permissions and install it on the repository.
2. Save its Client ID and private key as repository secrets `RELEASE_APP_ID` and `RELEASE_APP_PRIVATE_KEY` (PRs opened by this App run required checks).
3. In the `main` branch ruleset, require squash merges, linear history, and the `ci-passed` and `pr-title` checks.
4. Add a tag ruleset covering all tags that blocks creations, updates, and deletions, with the release GitHub App as the only bypass. Production deploys only release tags reachable from `main`.
5. Set repository variable `PRODUCTION_URL` to the app's base URL without a trailing slash. [deploy-status.yml](../../.github/workflows/deploy-status.yml) then updates the Deployments panel, reporting success once production responds with the release commit or failure on timeout. Run `pnpm cella infra logs` to diagnose failures.
