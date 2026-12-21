<!-- review:unreviewed -->
# Testing

This page explains what the [Vitest](https://vitest.dev) suite covers, how to run it, and where new tests belong.

### TL;DR

The suite's main job is proving that attacks fail; feature tests are the exception. Every package shares one root Vitest setup, and `pnpm test` starts the Docker test database and runs all non-UI suites. Storybook UI tests run separately in headless Chromium.

## Goals

A committed test guards a guarantee that must hold after a change ships. Add a test only when it:

- proves an attack fails
- reproduces a shipped bug
- pins a contract another module or app depends on
- checks a table-driven rule too wide to verify by inspection

Verify every change separately (with Playwright, a measurement, or a manual check reported in the PR description).

Judge a test by what breaks it. If only an implementation refactor breaks it, it mirrors the code and should be dropped (the common mirror is one `it` per method or branch). Combine branch tests that guard one property, such as a cap, into a single test of that property. Performance, UI, and refactor PRs add no tests by default.

### Security tests

A security test acts as an attacker: sign in as one user, attempt a forbidden action, and assert rejection. For example, user A listing another tenant's attachments must return `403`, paired with a control test listing user A's own attachments returning `200` to catch an always-403 bug. Three rules apply:

- Assert the exact rejection: HTTP status code or Postgres error, zero leaked rows, and expected side effects (such as a revoked grant).
- Describe the attack in the test title (such as `must not leak attachments via another tenant's id`).
- Every security fix adds a regression test reproducing the exploit.

The suite proves these attacks fail:

- **Crossing a boundary:** reading or writing another tenant's or organization's data via API or database under RLS.
- **Escalating a role:** a member performing an organization-admin action or editing a restricted field.
- **Assigning above yourself:** assigning a channel role, invitation, or accepted membership above the assigner's own.
- **Reusing revoked proofs:** replaying a revoked session, deleted account, spent OAuth code, or expired auth token.
- **Overreaching a scope:** using an API key or access token outside its granted access scope.
- **Planting a sign-in address:** adding an attacker's email to a victim's account via an accepted invitation.
- **Acting through a stale browser tab:** an idle browser tab replaying queued writes after another user signs in.
- **Over-asking for scope:** an MCP client gaining write scopes when the server specified none.
- **Holding a stolen session:** a copied session cookie terminating the owner's new sign-ins.
- **Outliving a session:** a sign-out failing quietly, or a link reopening access after its session ended.
- **Signing with a dead key:** an access token signed by a retired signing key, a forged signing key under a server key ID, or none.
- **Claiming an address via federation:** an identity provider asserting an email outside its allowed domains.
- **Steering the app with input:** open redirects, unregistered redirect URIs, or unsafe URLs in content.
- **Injecting SQL via input:** a table name from an auth token, a sort parameter, or a search pattern reaching SQL text.
- **Steering server requests:** a client metadata URL or push endpoint aimed at a private address.
- **Leaking secrets:** hashes, token secrets, or private keys exposed in responses, logs, or the CDC stream.
- **Leaking through error causes:** an identity provider's tokens or claims logged via an error's `cause`.
- **Booting with published secrets:** a public tunnel signing cookies or Yjs relay tokens with `.env.example`.
- **Probing for accounts:** an auth callback, form, or waitlist responding differently or slower for known addresses.
- **Spoofing another browser tab:** a copied source ID causing another user's browser tab to treat a write as its own and skip fetching it.
- **Reading deleted rows:** a range fetch or catchup returning a deleted row the caller never read before deletion.
- **Skewing the shared clock:** a future or maximum timestamp causing other tenants' writes to lose or fail.
- **Rendering raw user input:** a display name parsed as markup, a CSV export formula, or a co-editor's presence style.
- **Slow brute-forcing of MFA:** TOTP codes tried just below the lockout threshold over an extended period.
- **Serving active pages from storage:** an uploaded HTML file opened from a presigned URL.
- **Orphaning uploads:** uploaded files that no database row can ever reference.
- **Exhausting the server with shape:** a body, field, batch, or document past its size cap.
- **Exhausting a parser:** input that triggers disproportionate parser or regex work.
- **Holding the stream open:** an SSE client that stops reading to exhaust server memory.
- **Outlasting a removal:** an SSE stream still receiving frames for an organization the user left.
- **Abusing outbound email:** invitations, reminders, confirmations, or alerts sent past their rate caps.
- **Crashing on transient errors:** a brief database blip terminating a service process.
- **Abusing the health endpoint:** expensive work or leaked error text through public health checks.
- **Creating without bounds:** tenants or push subscriptions created faster than normal use.
- **Racing sign-in flows:** concurrent code requests, or sign-in starts that bloat the cookie header.
- **Flooding sign-in emails:** email rate caps bypassed by a known browser.

Route-wide rules in [route-guards.test.ts](../../backend/tests/security/route-guards.test.ts) cover app routes too. Beside it, `request-bodies.test.ts` checks that every request body is required, bounded, and excludes server-only columns, while `read-sweep.test.ts` sends every channel-ID and product-ID route an unauthorized row for each entity type and expects the same response as a missing row. The backend suite runs as `runtime_role` to exercise Postgres RLS policies.

## Running tests

```bash
pnpm test
```

### Variants

| Command | What it does |
| --- | --- |
| `pnpm test` | Runs all non-UI Vitest suites with a coverage summary |
| `pnpm test:storybook` | Runs Storybook component tests in headless Chromium. Excluded from `pnpm test` ([Storybook](#storybook)) |
| `pnpm shape:check app` | Re-runs core suites under an app-shaped config (release PRs and nightly) |
| `pnpm test:registry` | Iterates the app's own routes, types, tables, and policies (review-ready PRs touching any service or `shared`) |

`TEST_SUITE` selects `core` or `full`. Gate slower tests to `full` with `describe.skipIf(process.env.TEST_SUITE !== 'full')`.

### Running a subset

Start the test database once with `pnpm docker:test`, then call Vitest directly:

```bash
pnpm vitest run --project=backend            # one package
pnpm vitest run backend/tests/health.test.ts # one file
pnpm vitest run -t 'rate limiter'            # by test name
```

On a fresh test database, run the `backend` suite first to create and migrate the databases used by `yjs` and `cdc`. Packages without database access (`shared`, `sdk`) run without Docker.

## Conventions

- **Location:**
  - _Unit tests:_ beside source files, or in the module's `tests/` folder when there are several ([backend/src/lib/tests/](../../backend/src/lib/tests/)).
  - _Route and API tests:_ package `tests/` folder ([backend/tests/sign-in/](../../backend/tests/sign-in/), [backend/tests/security/](../../backend/tests/security/)).
  - _Integration tests:_ `tests/integration/`, only for replication slots, WebSockets, or real database logins.
- **Backend environment:** Test env vars are preset in [backend/vitest.config.ts](../../backend/vitest.config.ts). Never load `.env` in tests. Use the `#/` import alias.
- **Parallel workers and databases:** Backend test files run in parallel with one database per Vitest worker. Databases retain rows across files; clean up with `clearDatabase()`. Tests opening their own database connection read the URL from `shared/testing/test-db`. Because git worktrees share the test database, test migration branches against a throwaway database via `DATABASE_TEST_PORT`.
- **App config:** Template tests also run inside apps on that app's hierarchy and policies. Override config via `shared/testing/` helpers and restore afterward. Product fixtures must fill every ancestor column in the app's hierarchy, not just `organizationId`. Put app-specific entity tests in `*-app.test.ts`.
- **New packages:** Register new workspace packages with tests in root [vitest.config.ts](../../vitest.config.ts) (`projects` and `coverage.include`).
- **Mutation hooks:** Test product mutation hooks using `frontend/src/query/tests/mutation-hooks-kit.ts` (example: `attachment-mutation-hooks.test.ts`).

## Storybook

Frontend components are tested via stories in Vitest browser mode with Playwright:

```bash
pnpm --filter frontend exec playwright install chromium # one-time browser install
pnpm sdk                                                # stories import generated SDK types
pnpm test:storybook                                     # run Storybook tests
```

Each story's `play` function executes during the run. Run `pnpm test:storybook` before merging frontend changes. `pnpm story` only starts the interactive dev server and runs no tests.
