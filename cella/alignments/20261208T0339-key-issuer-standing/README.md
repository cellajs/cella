---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: apiKeyRefusal, findApiKeyWithAccount, ApiKeyCacheEntry
---

# A key works only while its issuer could still issue it

`apiKeyRefusal` in `backend/src/modules/service-accounts/helpers/api-key.ts` now also refuses a key whose issuer
(`api_keys.created_by`) may no longer manage its service account (`mayManageServiceAccount`: update the organization
and grant the account's role), judged by the issuer's memberships alone. Such a key and the access tokens minted with
it answer 401 `invalid_api_key`, as a revoked key does. Before the upgrade, an organization admin rolls each key the
query below lists.

## What & why

A demoted or removed admin kept their admin service account's keys and acted through them with no expiry.
`findApiKeyWithAccount` now reads the bound organizations with the issuer's memberships there, and `apiKeyRefusal`
takes that whole row. A key a system admin issued without a membership in the organization stops: a system admin's
power needs a recent factor step-up, which no key use gives, so an organization admin issues lasting keys.

## Blast radius

Every app with live API keys. A key whose issuer left, was demoted or deleted, or held only system admin power, stops
at its next use, within 10 seconds. No schema change, lens or cache bump.

## Run

No script: manual.

## Manual steps

1. Run the query below on production. Replace `('admin')` with the organization roles your `permissions-config.ts` gives `update` on the organization.
2. For each listed key, an organization admin rolls it (Create API key with `rollFrom`) and deploys the new key before the upgrade.
3. An app call of `apiKeyRefusal(apiKey, account)` passes the row `findApiKeyWithAccount` returns.

```sql
SELECT k.id, k.name, k.prefix, a.id AS service_account_id, a.name AS service_account, k.created_by
FROM api_keys k
JOIN service_accounts a ON a.id = k.actor_id
CROSS JOIN LATERAL jsonb_array_elements(a.bindings) AS b
WHERE k.revoked_at IS NULL
  AND (k.expires_at IS NULL OR k.expires_at > now())
  AND a.status = 'active'
  AND NOT EXISTS (
    SELECT 1 FROM memberships m
    WHERE m.user_id = k.created_by
      AND m.channel_type = 'organization'
      AND m.channel_id::text = b->>'organizationId'
      AND m.role IN ('admin')
  );
```

## Verify

```sh
pnpm check
```

After the rolls, the query returns no rows. A `PATCH` of the organization with a key whose issuer was demoted to member answers 401 `invalid_api_key`.
