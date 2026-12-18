---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: createLtiContextChannel, set_config
---
<!-- review:unreviewed -->

# An LTI launch runs in a tenant transaction

`finishLtiLaunchOp` opens the connection's tenant with `tenantWriteById`, and `createLtiContextChannel` in the pinned `lti-context-channel.app.ts` receives the launching person's organization context in place of a bare database context. An app whose stub creates a channel inserts through the tenant quota and dispatches `<type>.created` with that context.

## What & why

The launch ran in a transaction no tenant helper opened. An app's channel create there could not call `tenantWrite`, so it skipped the tenant quota, set `app.tenant_id` by hand and repeated its `<type>.created` handler inline, and CDC recorded those rows without provenance. The stub now gets an `OrganizationMemberContext`: `insertWithinTenantQuota` and `dispatchMutation` take it as a request's context.

## Blast radius

Apps whose `ltiContextChannelType` answers a channel below the organization. A stub typed on `DbContext` still compiles and keeps skipping the quota. A full quota now refuses the launch with a 403 `restrict_by_app` page.

## Run

No script: manual.

## Manual steps

1. Type the stub's first parameter `OrganizationMemberContext` from `#/modules/organization/operations/member-context`.
2. Insert the channel through `insertWithinTenantQuota(memberCtx, '<type>', insert)`, as the type's create operation does.
3. Dispatch `<type>.created` with `memberCtx` and `{ after }`, and remove the handler's work the stub repeated inline.
4. Remove a raw `set_config('app.tenant_id', ...)` from the stub: the transaction names the tenant.
5. The launch gives the person their role in the new channel after the stub returns: a `<type>.created` handler finds no membership of theirs in it yet.

## Verify

```sh
grep -rn "set_config" backend/src/modules/auth/flows/lti   # nothing
grep -n "insertWithinTenantQuota\|\.created" backend/src/modules/auth/flows/lti/lti-context-channel.app.ts   # both, in an app that creates a channel
# A first launch of a new context by an instructor: the channel exists, its `<type>.created` rows exist, and their activities name the person
# The same launch in a tenant whose quota of that type is full answers a 403 page and creates no account
pnpm check
```
