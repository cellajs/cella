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
`usage.previous_day` and `usage.previous_project_day`, each when the app knows it. A request answered 400 or above
names its day alone and keeps none: a monitor counts it as no usage. The span carries
`organization.timezone`, `proof.type`, `user_agent.original` and the client hints. A log line written in a request
names its tenant's kind as `tenantKind`. Every service's exported log record names a line's ids with dots, the
tenant, the organization and the user as spans do: `tenant.id`, `tenant.kind`, `organization.id`, `user.id` and
`request.id`, and no sign-in session id. The app keeps
each user's last two active days per organization (`active_days`) and overall (`actors`). The browser sends a log
record per route, whose body and `event.name` are `page.viewed`, and the visible time as the session's duration. The
point: a monitor counts users over any range without keeping a person's days.

## Blast radius

Every app: a migration, and its app-owned marketing module misses the privacy sentences. An app that deletes accounts
its own way must clear the new `actors` columns. No SDK, stream or client cache shape changes; no lens. An app's own
log calls need no change: the line keeps its camelCase keys. A monitor that read `userId` or `tenantId` on a log
record now reads `user.id` or `tenant.id`. An app whose own request logger writes a placeholder such as
`userId: 'na'` drops it: the export sends whatever that key holds as the user's id.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: the table `active_days` with its runtime grant, and the two `actors` columns. No data moves: the first request of a day answered below 400 stamps a user's first pair.
2. Every pair starts empty. Each user's first such request after the upgrade then names `none` as the day before, as a new user's does. An app that already reports to a monitor counts its returning users as new on that day, and a range across it counts them twice. Upgrade before a monitor's counts matter, or let the monitor's days start after the upgrade.
3. In `frontend/src/modules/marketing/legal/privacy-text.tsx`, copy upstream's new paragraph after the servers' record (the day a request falls on, the days before it, the two days kept until the account goes), the proof kind and the organization's time zone in that record, and the three sentences on page views, the first page's referring site and campaign, and the visible time. Drop the id of the sign-in session from the sentence on log lines. Move `lastUpdated`.
4. In `legal-config.ts`, add `'the site and campaign you came from'` and `'days you were last active'` to the Monitoring entry of `sharedDataTypes`, turn `'sign-in session and page load ids'` into `'page load ids'`, and add upstream's `usage_days` entry, which names the days the primary database keeps.
5. A deletion of the app's own that nulls `lastSeenAt` without `clearActorActivity` also nulls `lastActiveDay` and `previousActiveDay`.
6. An app whose router file is its own calls `trackPageViews(router)` after `createRouter`, as `frontend/src/routes/router.ts` does.
7. A test of the app's own that mocks `@sentry/browser` and imports `~/lib/monitoring` adds `captureSession`, `logger.info`, `setAttribute`, and a `getIsolationScope` that returns a scope with `getSession`, and runs in jsdom.

## Verify

```sh
pnpm generate
pnpm vitest run backend/tests/active-days.test.ts backend/tests/security/account-deletion.test.ts
pnpm check
```
