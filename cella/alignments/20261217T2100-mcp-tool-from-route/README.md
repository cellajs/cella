---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: approvalRequired, docs.needs_approval, docs.tool_approval.text
---
<!-- review:unreviewed -->

# An MCP tool takes its text from its route

`xMcpTool` holds `entity` alone. Remove `description` and `approvalRequired` from each route that is an MCP tool, and move what the tool description said into the route's own `description`.

## What & why

A tool's title and description are the route's `summary` and `description`, so one text describes an operation in the docs and to a model. `approvalRequired` enforced nothing and no client read it: each write now carries the standard `destructiveHint`, on which a client asks its user first. An argument the route refuses is a tool result with `isError`, where it was a JSON-RPC error.

## Blast radius

Apps with MCP tools of their own. A client that read `_meta.approvalRequired` or matched the JSON-RPC error of a refused argument changes too. No database change.

## Run

No script: manual.

## Manual steps

1. Reduce each `xMcpTool` to `{ entity: '<entity>' }`.
2. Read the route's `description` as a model would: add what the tool description said and it does not.
3. Remove an app's own copy of the locale keys `docs.needs_approval` and `docs.tool_approval.text`.

## Verify

```sh
grep -rn "approvalRequired" backend/src frontend/src   # 0
pnpm check
```
