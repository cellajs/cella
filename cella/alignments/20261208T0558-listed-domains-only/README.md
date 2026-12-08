---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: provesAddress, claimValues, claim_values
---

# An address proves only on a listed domain

`provesAddress` in `backend/src/modules/auth/flows/sso/helpers/address-authority.ts` no longer accepts a subdomain of a
connection's claim value: an institution proves an address only on a domain the connection lists. Before the upgrade,
run the query below and add each subdomain the institution's people sign in with to that connection's domains.

## What & why

A connection on `uni.edu` proved `alice@med.uni.edu`, a domain another tenant's connection could hold, and the account
took the invitations to that address. A first sign-in with an address on an unlisted subdomain now answers 409
`sso_email_unproven` with the offer to prove the inbox by mail, and a later sign-in or connect no longer adds such an
address to the account.

## Blast radius

Apps with SSO connections whose people sign in with addresses on subdomains the connection does not list. The data
changes, no code: no schema change, lens or cache bump.

## Run

No script: manual.

## Manual steps

1. Run the query below on production: each row is an account whose institution asserted an address on an unlisted subdomain.
2. For each subdomain an institution vouches for, add it to the connection's domains in its settings; another connection's domain is refused.

```sql
SELECT DISTINCT i.user_id, i.email, c.id AS connection_id, c.name AS connection, split_part(i.email, '@', 2) AS domain
FROM identities i
JOIN connections c ON c.id = i.connection_id
WHERE i.kind = 'sso'
  AND i.email IS NOT NULL
  AND NOT (split_part(i.email, '@', 2) = ANY (c.claim_values))
  AND EXISTS (SELECT 1 FROM unnest(c.claim_values) AS v WHERE split_part(i.email, '@', 2) LIKE '%.' || v);
```

## Verify

```sh
pnpm check
```

After the domains are added, the query returns no rows. A first sign-in asserting `x@sub.<listed domain>` through a connection that lists only `<listed domain>` answers 409 `sso_email_unproven`.
