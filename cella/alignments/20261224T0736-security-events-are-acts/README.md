---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: recordSecurityEvent, securityEvents, SecurityEventTypes, record-security-event, security-event-types
---
<!-- review:unreviewed -->

# A security event is an act

The upgrade applies this alignment's rename table to the app's files and to its last upgrade point before it merges: 22 names. `recordSecurityEvent` is `recordAct`, a module declares `acts` (was `securityEvents`), an app extends `ActTypes` from `act-types.ts`, and CDC's `SecurityActivity` is `Act`. Left to the app: its own comments that say "security event".

## What & why

An activity comes from a row change CDC reads from the WAL, or from an act the API records without writing a row, through a message that outlives a rollback (a sign-in, a denial, a bundle download). Nothing set these apart by security: `kind` already sorts activities by topic, and a bundle download is no security matter. `recordAct`, `acts`, `ActTypes` and `ActDeclaration` say what they record.

## Blast radius

An app that records its own acts, declares `acts` in a module or extends `ActTypes`. The logical message prefix (`activity-event`), the stored activity types and the wire stay: no migration, no `clientCacheVersion` bump.

## Run

No script: the upgrade applies `renames.json` and commits the result on the upgrade branch with the trailer `Cella-Renames`. To apply the table outside an upgrade:

```sh
pnpm cella align rename 20261224T0736-security-events-are-acts           # report only
pnpm cella align rename 20261224T0736-security-events-are-acts --write   # apply to the tracked files
```

## Manual steps

1. Rewrite the app's own comments and log lines that say "security event" to say "act".

## Verify

```sh
pnpm check
git grep -n -i -E "security ?event" -- ':!cella/alignments'   # prints nothing
```
