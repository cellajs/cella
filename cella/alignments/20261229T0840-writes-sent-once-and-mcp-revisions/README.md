---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: mutationRetry, toolAction, InsufficientScopeError, protocolVersions, isProtocolVersion, handleMcpMessage, startStreamSessionRecheck, stopMcpService, stopOauthService, verifyAccessToken, setActorFromToken, encryptData, reported_try_later
---
<!-- review:unreviewed -->

# Unsynced writes are sent once, an access token works at one endpoint, the data key is a list, and the MCP endpoint serves 2026-07-28

An app gives each own mutation that counted on the default retry a `retry` of its own, requests a token for the endpoint it calls, renames any act type, signal type, `operationId` or method and path that two modules declare, and updates own code and tests that use `toolAction`, `handleMcpMessage`, `verifyAccessToken`, `stopMcpService`, `stopOauthService` or `startStreamSessionRecheck`.

## What & why

The query client's mutation default is `retry: false`, and `mutationRetry` is deleted: a write without a response may still run on the server, and a repeat sent a newsletter up to four times. Sync writes keep `syncWriteRetry`, and a write without a response gets one global toast. An access token is accepted only at the resource it was issued for: the API or the MCP endpoint. `DATA_ENCRYPTION_KEY` takes a list whose first key encrypts, and an hourly job rewrites stored values under it. Duplicate acts, signals and routes throw at boot. The MCP endpoint drops batches and revision 2025-03-26, serves 2026-07-28, rejects unknown tool arguments, and reads a tool's scope from the route. Listeners close through `closeServer`.

## Blast radius

Every app: own mutations without `syncWriteOptions` no longer retry or pause offline. Apps with own MCP tools, own service entry files, own values stored through `encryptData`, an integration that uses one token on REST and MCP, or a monitor that counts `rejection.type` read the steps. No `clientCacheVersion` bump and no database change.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. An own mutation without `syncWriteOptions` that relied on three retries after a network failure, or on waiting offline, sets its own `retry`, and only where the server can carry out the same write twice.
2. Not caught by the compiler. An own test that pauses a mutation offline under the client's defaults spreads `syncWriteOptions` into its options.
3. Caught at boot and by `pnpm check`. Two modules that declare the same act type, signal type, `operationId`, or method and path: rename one.
4. Caught by the compiler. `toolAction` is deleted: a tool's scope and read hint come from the route's `xScope`, else from `xMcpTool.entity` and the method.
5. Caught by the compiler. `stopMcpService()` and `stopOauthService()` return a promise to await, and an own listener closes through `closeServer(server)` from `shared/service/service-lifecycle`.
6. Caught by the compiler. `startStreamSessionRecheck()` returns its stop function and runs as an `api` daemon of the entities module: delete an own call.
7. Caught by the compiler. `handleMcpMessage` returns `{ status, body }`, and `InsufficientScopeError`, `protocolVersions` and `isProtocolVersion` are deleted.
8. Not caught by the compiler. An own test that posts an array to the MCP endpoint expects the JSON-RPC error `-32600`, and one that sends `MCP-Protocol-Version: 2025-03-26` expects status 400.
9. Not caught by the compiler. An own test that calls a tool with an argument the tool does not list expects an `invalid_request` tool error, and one that compares a tool error's text allows the JSON of the problem's other members at its end.
10. Not caught by the compiler. A registered OAuth app whose redirect URIs are `http` loopback addresses is asked for consent on every authorization: a test that expects a code without consent registers an `https` redirect URI.
11. Not caught by the compiler. A monitor that counts `rejection.type` over every span now counts the internal span of a rejected tool call, which carries the outer request's `request.id`.
12. Not caught by the compiler. An own script that sends a body through `getS3Client()` gets an error when storage takes more than 10 seconds to respond, after two attempts.
13. Not caught by the compiler. An integration or test that sends an MCP token to a REST route, or an API token to the MCP endpoint, gets `401`: it requests one token for each `resource`.
14. Caught by the compiler. `verifyAccessToken` and `setActorFromToken` take one `ResourceRef`. Own code that runs a route in process for an MCP request passes `{ ...ctx.env, mcpToolCall: true }` as the second argument of `app.fetch`.
15. Not caught by the compiler. An own test that posts to the MCP endpoint without `MCP-Protocol-Version` expects status 400 and the JSON-RPC error `-32020` for every method but `initialize`.
16. Not caught by the compiler. An app that stores own values through `encryptData` adds their rewrite to `reencryptStoredValues` (a `// fork:` edit): an operator may drop an older data key once that job logs that every stored value is under the first key.
17. Not caught by the compiler. An own mutation whose `onError` toasts a failure that is no `ApiError` excludes `isNetworkError`, which the global handler toasts as `error:write_unconfirmed`. Caught by the compiler: `error:reported_try_later` is deleted.
18. After the CLI release that knows `rotatable: list`: set it on `DATA_ENCRYPTION_KEY` in `cella/infra/description.yml` in the same PR as the CLI bump, and run an apply. `rotate-data-keys` then rotates the key in three runs.

## Verify

```sh
pnpm check
pnpm test
```
