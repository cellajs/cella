---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: archiveCloses, archivedChannelIds, isHomeArchived, includeDescendants, channel.archived
---

# An archived channel closes everything below it

`archiveCloses` (`shared/src/permissions/archive-closes.ts`) refuses a write when any channel above the subject is
archived, for a channel subject too, and the relay's `isUnderArchive` and the frontend's `archivedChannelIds` follow.
`includeDescendants` now sets only the children's own flag, which lists read. An app check that reads one row's
`archived` to close a write reads every ancestor instead.

## What & why

The veto stopped at the subject's deepest non-null ancestor and never read a channel's ancestors, so archiving a course
without its sections left them writable, against the docs' "every create inside it". Now a section under an archived
course refuses updates, deletes and creates, an invitation into it waits, an LTI launch or import seats nobody new in
it, and the relay refuses its documents. A channel's own delete still passes, a member's removal and leave pass in it
as in an archived channel, and `ignoreArchive` still reaches an archived channel.

## Blast radius

Apps with a channel below another below the organization. An app that left children live under an archived parent,
or unarchived one under it, sees them close. No lens, no cache bump, no schema change. An app with one channel level
is unaffected.

A channel `update` or `delete` route now reads the archived ids `orgGuard` provides: an app route that updates or
deletes a channel below another sub-organization channel without `orgGuard` answers the 500 of
`backend/src/permissions/archive.ts`.

## Run

No script: manual.

## Manual steps

1. Find app checks that close a write on one row's `archived` and decide whether an archived ancestor should close them too: `archiveClosesJoin` in `backend/src/permissions/archive.ts` answers it for a join, as the template's invitation accept, LTI launch and LTI import ask it.
2. Give every app route that updates or deletes a channel `orgGuard`. A context the app builds by hand and hands to `getValidChannel`, `getValidProduct`, `canCreateEntity` or `splitByPermission` states `archivedChannelIds`: a channel write below another sub-organization channel now reads it, and a context without it answers 500.
3. Reword app texts that promise a nested channel keeps working under an archived parent, such as an archive switch's label.

## Verify

```sh
pnpm check
```

Archive a parent channel without `includeDescendants`, then update a child channel, create a product in it and edit a
product's description there: each answers 403 `channel_archived`, and the relay refuses a new socket for the document.
The child's `archived` flag stays false.
