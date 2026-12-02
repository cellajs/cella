---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: sharedDataTypes, PrivacyText, clearActorActivity, lastSeenAt: null, setRequestSpanAttributes, trackPageViews
generate: true
---

# Request spans name the days a request counts on, and the browser sends page views

An app runs `pnpm generate` for the new table `active_days` and the columns `actors.last_active_day` and
`actors.previous_active_day`. It copies into its own `privacy-text.tsx` and `legal-config.ts` what the servers and the
browser now send to monitoring.

## What & why

A request span in an organization names `usage.day`. For a user's session or access token it also names
`usage.previous_day` and `usage.previous_project_day`, each when the app knows it. The span carries
`organization.timezone`, `proof.type`, `user_agent.original` and the client hints. A log line written in a request
names `tenant.kind` beside `tenantId`. The app keeps each user's last two active days per organization (`active_days`)
and overall (`actors`). The browser sends a `page_view` log record per route and the visible time as the session's
duration. The point: a monitor counts users over any range without keeping a person's days.

## Blast radius

Every app: a migration, and its app-owned marketing module misses the privacy sentences. An app that deletes accounts
its own way must clear the new `actors` columns. No SDK, stream or client cache shape changes; no lens.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: the table `active_days` with its runtime grant, and the two `actors` columns. No data moves: the first request of a day stamps a user's first pair.
2. Every pair starts empty. Each user's first request after the upgrade then names `none` as the day before, as a new user's does. An app that already reports to a monitor counts its returning users as new on that day, and a range across it counts them twice. Upgrade before a monitor's counts matter, or let the monitor's days start after the upgrade.
3. In `frontend/src/modules/marketing/legal/privacy-text.tsx`, copy upstream's new paragraph after the servers' record (the day a request falls on, the days before it, the two days kept until the account goes), the proof kind and the organization's time zone in that record, and the three sentences on page views, the first page's referring site and campaign, and the visible time. Move `lastUpdated`.
4. In `legal-config.ts`, add `'the site and campaign you came from'` and `'days you were last active'` to the Monitoring entry of `sharedDataTypes`, and upstream's `usage_days` entry, which names the days the primary database keeps.
5. A deletion of the app's own that nulls `lastSeenAt` without `clearActorActivity` also nulls `lastActiveDay` and `previousActiveDay`.
6. An app whose router file is its own calls `trackPageViews(router)` after `createRouter`, as `frontend/src/routes/router.ts` does.
7. A test of the app's own that mocks `@sentry/browser` and imports `~/lib/monitoring` adds `captureSession`, `logger.info`, `setAttribute`, and a `getIsolationScope` that returns a scope with `getSession`, and runs in jsdom.

## Verify

```sh
pnpm generate
pnpm vitest run backend/tests/active-days.test.ts backend/tests/security/account-deletion.test.ts
pnpm check
```
