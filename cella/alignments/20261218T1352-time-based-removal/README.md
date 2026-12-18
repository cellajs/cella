---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: runRetention, mockPastIsoDate, archived
generate: true
---
<!-- review:unreviewed -->

# Quiet channels, accounts and organizations end by themselves

The nightly `retention` job archives a channel below the organization nothing changed in for `quietChannelDays`, removes an archived channel `archivedChannelDays` after its archive, deletes an account in no organization `inactiveAccountDays` after its holder was last seen, and sets a tenant to `deleted` once its organization was quiet for `quietOrganizationDays`. An app generates the new channel column `expiresAt`, gives its archived channels an end, and reads its periods, seeds and tests before the first nightly run.

## What & why

`appConfig.retention` gains `quietChannelDays` (365), `archivedChannelDays` (730), `quietOrganizationDays` (730) and `inactiveAccountDays` (730). An archive writes `expiresAt` on the channel row, an unarchive clears it, and `ChannelBase` carries it. Until now nothing ended by time: a course, a project or the account of someone who left stayed until a person deleted it.

## Blast radius

Every app. The first nightly run archives each channel that was already quiet that long, deletes each account already inactive that long for good, and sets each quiet tenant to `deleted`. One column per channel table. No `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. Set the four periods in the app's config where a default does not fit; the privacy page and the docs' retention schedule state them.
2. Run `pnpm generate`, which adds `expires_at` to each channel table, and append the statement of [data.sql](./data.sql) once per channel table below the organization.
3. Add `expiresAt: null` to each channel object the app builds by hand (a story, a test, a mock): the type check reports them.
4. Date the channel rows a seed inserts below the organization from the seed's run (`createdAt: getIsoDate()`): a mock date lies past `quietChannelDays`, and the first nightly run archives the row.
5. In a test that calls `runRetention()`, give each account it still reads a membership or a recent `actors.last_seen_at`: a mock account's creation lies past `inactiveAccountDays`.
6. Give what a `<channelType>.deleted` handler of the app does beyond the database's cascade a step of `appRetentionSteps` too. The job removes a channel without the handlers, and the app's steps run before that removal: the step selects the rows itself (`archived AND expires_at < now()`).
7. Tell users before the deploy: the privacy policy promises notice of a material change.

## Verify

```sh
pnpm generate
pnpm sdk
pnpm --filter backend test tests/retention-rules.test.ts
pnpm check
```

After the migration, `SELECT count(*) FROM "<table>" WHERE "archived" AND "expires_at" IS NULL` answers 0 for each channel table below the organization.
