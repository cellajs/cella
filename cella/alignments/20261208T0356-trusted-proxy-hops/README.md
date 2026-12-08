---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: getIp, trustedProxyHops, x-forwarded-for
---

# The client address skips a declared number of proxies

Set `trustedProxyHops` in each mode file of `shared/config/` to the number of proxies in front of the API that append
their peer to `X-Forwarded-For`. `getIp` (`backend/src/utils/get-ip.ts`) takes the entry that many places from the
right, and at 0, the default, the socket's peer. The template sets 1 in production, staging and test.

## What & why

`getIp` took the rightmost entry, right behind exactly one proxy. With none, a client chose the address the system admin
allowlist and rate limits read; behind two, it was the inner proxy's. A header with fewer entries than the count now
gives no address: the allowlist matches nobody, and a rate limit keyed by address answers 400.

## Blast radius

Every app that changed its deploy topology or its mode files. An app on the template's load balancer inherits 1 in
production and staging. A mode left at 0 behind a proxy refuses every system admin and puts all clients in one rate
limit bucket. No schema change, lens or cache bump.

## Run

No script: manual.

## Manual steps

1. Count the appending proxies in front of the API in each deployed mode: a load balancer and a reverse proxy behind it make 2.
2. Set `trustedProxyHops` to that count in the mode's `shared/config/config.<mode>.ts`; leave it out where nothing proxies.
3. An app test that sends `X-Forwarded-For` runs in a mode whose count matches the entries it sends.

## Verify

```sh
pnpm check
```

From outside, send `X-Forwarded-For: <an allowlisted address>` with a system admin's session to a system route: it
answers as for an address off the allowlist. Two clients far apart get separate rate limit buckets.
