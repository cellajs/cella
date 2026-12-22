---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: createLtiContextChannel, ltiContextRole, setsUpLtiContext, lti_context_not_set_up
---
<!-- review:unreviewed -->

# The first launch into an LTI context sets it up, whatever the person's role

A launch into a context without a channel now creates it for any role `ltiContextRole` maps, where only a role that
may update the channel type did. `createLtiContextChannel` in the app's `lti-context-channel.app.ts` then runs for a
Learner's launch too, and the `createdBy` it is handed is the connection's service account. The 409
`lti_context_not_set_up` page, its locale keys and `setsUpLtiContext` are gone.

## What & why

A platform that shows the tool in every course sends a student first in most courses, who got the 409 page until a
teacher opened the course. `finishLtiLaunchOp` creates the channel for every mapped role, records the connection's
service account as its creator, and gives the person only their mapped role. First launches of one context take turns,
so a class that opens a new course at once enters one channel.

## Blast radius

Apps whose `ltiContextChannelType` returns a channel below the organization. An app whose `createLtiContextChannel`
checks the person's permission, records `memberCtx.var.user` as creator or gives them a membership now does so for
learners. Apps that map contexts to the organization are unaffected. No database, wire or cache change.

## Run

No script: manual.

## Manual steps

1. In `backend/src/modules/auth/flows/lti/lti-context-channel.app.ts`, make `createLtiContextChannel` record the `createdBy` it is handed, check none of the person's permissions and give nobody a membership: the launch applies the person's mapped role after it returns.
2. In the same file, reword the comments that say a staff or Instructor launch sets a context up (`LtiContextChannelFacts.createdBy`, `createLtiContextChannel`, `ltiContextRole`), as the template's copy reads.
3. Remove `lti_context_not_set_up` and `lti_context_not_set_up.text` from the app's locale files, and app tests that import `setsUpLtiContext`.

## Verify

```sh
! git grep -nE "setsUpLtiContext|lti_context_not_set_up" -- backend frontend shared
pnpm check
```

Then launch a context that has no channel yet with the Learner role alone: the launch redirects (303) to the embedded
page, the Learner holds the channel's lowest role, and the channel's `created_by` is the connection's service account.
