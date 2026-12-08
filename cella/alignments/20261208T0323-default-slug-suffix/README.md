---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: slugFromEmail
---

# A new account's default slug ends in a random suffix

`slugFromEmail` in `backend/src/utils/slug.ts` returns the slug of the address's part before the `@`, a hyphen and six
random lowercase letters and digits: `jonas.peeters@example.com` gives `jonaspeeters-x7k2p9`. Stored accounts keep
their slugs. App code or tests that expect a new account's slug to equal that part of its address change.

## What & why

A magic-link, OAuth (Google, Microsoft) or SSO sign-up took the part before the `@` as the slug, so a slug check or a
profile URL told whether an account held an address with that part. An address whose part before the `@` has no slug
characters still gets `user-<random>` from `generateUniqueSlugs`. A GitHub sign-up keeps its login as the slug.

## Blast radius

App code that builds a user's slug or profile URL from an address, and app tests that assert a signed-up account's
slug. No data, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Find app code that derives a user slug from an address (`slugFromEmail`, or the address split at `@`) and read the slug from the user row.
2. In app tests that sign up an account, match its slug as `<part>-` followed by six lowercase letters or digits.

## Verify

```sh
pnpm check
```

Sign up with a magic link as `probe@example.com`: the new account's slug matches `^probe-[a-z0-9]{6}$`, and
`PATCH /me` with the slug `probe` from another account answers 200.
