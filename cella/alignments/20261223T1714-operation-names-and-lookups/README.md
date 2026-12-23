---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: lti_connection_limit, lti_member_limit, forbidden_auth_method, operations/delete-attachments, operations/create-attachments, operations/delete-memberships, operations/get-members, operations/get-users, operations/mark-read, 'forbidden'
generate: false
---
<!-- review:unreviewed -->

# An operation function follows its operationId, and a lookup says how it looks

The upgrade applies this alignment's rename table to the app's files and to its last upgrade point before it merges: 103 names. A handler calls `<operationId>Op` from `operations/<operation-id>.ts`, a `read*` function is `find`, `fetch`, `load` or `require` by what it does, and a function that only updates memory is `note*`. Left to the app: twelve moved files it may import, three error types and one lane status.

## What & why

Thirty-nine operation functions had another name than the operation they implement (`getMembersOp` for `listMembers`), so a reader searched twice. `read` is the permission action: a database query that may miss is `find`, a network request `fetch`, a cached copy `load`, and a lookup that throws a 4xx is `require`. `record` writes a row and `note` updates memory. A limit error ends in `_limit_reached` and a lane without a read route is `denied`. `cella/AGENTS.md` states the rules.

## Blast radius

Every app that imports a template operation or wraps `readOne`, `readAllRows`, `readSession` or `readSignedInUser`. No operation id and no SDK name changes. Four error types and the catchup response's lane status change on the wire: `clientCacheVersion` rises.

## Run

No script: the upgrade applies `renames.json` and commits the result on the upgrade branch with the trailer `Cella-Renames`. To apply the table outside an upgrade:

```sh
pnpm cella align rename 20261223T1714-operation-names-and-lookups           # report only
pnpm cella align rename 20261223T1714-operation-names-and-lookups --write   # apply to the tracked files
```

## Manual steps

1. Twelve operation files moved outside the table, because a token would also hit an app's own files: `create-attachments`, `delete-attachments`, `create-organizations`, `delete-bundles`, `delete-submissions` and `delete-users` take `batch-` in front, `delete-memberships` is `batch-delete-members`, `get-members` and `get-users` are `list-*`, `mark-read` is `mark-notifications-read`, the invitations module's `resend-invitation` is `resend-invitation-with-token`, and `sso-recovery` is `send-sso-recovery-link`. The typecheck lists each app import to repoint.
2. `checkMemberInviteOp` moved from `plan-invites.ts` to `check-member-invite.ts`.
3. An app's channel module sets `fetchOne` (was `readOne`) through the table; rename the app's own function beside it (`read<Channel>`) to `fetch<Channel>`.
4. Not caught by the compiler: `lti_connection_limit`, `lti_connection_limit_link_used` and `lti_member_limit` end in `_limit_reached` (`lti_connection_limit_reached_link_used`). Rename the keys and their `.text` keys in the app's other languages, and any reader of the type.
5. Not caught by the compiler: the table renames the locale key `forbidden_auth_method` to `invalid_auth_method` in every language; a monitor or test that matches the old type by string follows by hand.
6. A client of the catchup response that compares a lane's status to `'forbidden'` compares to `'denied'`. The error type `forbidden` of a 403 response stays.
7. An app's own operation functions follow the rule by hand: `<operationId>Op` in `operations/<operation-id>.ts`.

## Verify

```sh
pnpm check
pnpm test:registry
git grep -n -E "lti_(connection|member)_limit(_link_used)?['\"]"   # prints nothing
```
