---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: organizationRoles, deleteLoneOrganizationMembership
---

# An organization membership a channel brought along ends with its holder's last membership below

Read each channel's `organizationRoles`: an organization membership at a role it names, other than the organization's
most privileged, now ends after the commit that ends its holder's last membership below the organization. Delete the
app's own cleanup of such rows, such as an `onMutation` handler on a channel's `.deleted`.

## What & why

`memberships-listeners.ts` calls `endLoneOrganizationMemberships` off the CDC stream: on a `membership.deleted` below
the organization, and on a channel's delete, whose `formerMemberIds` names the users whose memberships its cascade took
along. After the commit, two removals that commit together see each other, and a repeat ends nothing.

## Blast radius

Apps whose channels declare `organizationRoles`; the template declares none. A role mapped there that people are also
invited to the organization at, such as `member`, ends too once its holder joined a channel and left it. No database
change, no lens.

## Run

No script: manual.

## Manual steps

1. Each value in `organizationRoles` (`shared/config/hierarchy-config.ts`): keep it only where a person with no membership below should leave the organization at that role.
2. Delete the app's own removal of brought-along organization memberships, in a mutation handler or an operation, and the queries only it used.

## Verify

```sh
pnpm check
pnpm unused
```

Then remove someone's last membership below the organization, or delete the channel they were in alone: their
organization membership at the brought-along role is gone a moment later, and their organization list drops it.
