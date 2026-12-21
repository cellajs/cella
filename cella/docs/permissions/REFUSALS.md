<!-- review:unreviewed -->
# Refusals

This page maps each rejected request on a tenant, channel, row, or user to its exact HTTP status, error type, and rationale.

### TL;DR

Every rejection condition maps to one consistent response across all routes and tests. Error responses never confirm whether a resource ID exists to callers who cannot read it, and caller-triggered errors are never logged as application faults.

## Error response format

Rejections caused by the caller's request or state log at `warn` or `info` severity with no log ID. Severity `error` is reserved for application faults, such as a required row unexpectedly missing.

Extra fields listed beside an error type (such as `resource`, `entityType`, or `reason`) appear as top-level properties in the RFC 9457 error body.

## Situations

| Situation | Response | Why |
| --- | --- | --- |
| Tenant is missing, inactive, not bound to the actor, or not the API key's tenant | 403 `forbidden`, `resource: 'tenant'` | Tenant IDs are not secret (every member knows theirs); one response simply states "not yours" |
| Unreadable or missing resource inside a tenant: wrong organization, channel, product, home channel in a list query or create, or invitation | 404 `not_found`, `entityType` | Returning 403 would confirm the ID exists. API keys or access tokens missing the scope of a secondary entity type also get 404, except on the home channel specified in a create |
| Denied action on a readable row, denied create in a readable home, or bulk call where nothing is allowed | 403 `forbidden`, `entityType` | The caller can already read the target resource |
| API key or access token lacks all scopes declared by the route | 403 `forbidden`, `reason: 'insufficient_scope'`, `scope` | Confirms no resource ID because the check runs before loading any row |
| Channel members, invitation list, or invite request without `user` read at that channel | 403 `forbidden`, `entityType: 'user'` | The caller can read the channel; the response identifies the unreadable entity type |
| Write inside or targeting an archived channel | 403 `channel_archived`, `entityType` | The caller can read the channel; the response identifies the blocking state |
| Assigning a channel role higher than the caller's, or acting on a member or service account with a higher role | 403 `forbidden`, `reason: 'role_exceeds_actor'`, `role` | The caller can act on the channel; the response identifies the disallowed role |
| Disallowed list option (such as filtering by another user's role) | 403 `forbidden`, `reason` | Rejected rather than ignored; dropping a filter would return a wider list than requested |
| Another user the caller cannot see (missing or unseen) | 403 `forbidden`, `entityType: 'user'` | One uniform response hides whether the user account exists |
| Channel slug already used by another channel of the same type in the tenant | `slug_exists` on create/rename; slug check returns 409 (taken) or 204 (free) | Slugs are unique only per tenant (included in every channel URL), avoiding cross-tenant disclosure |

For sign-in, token, quota, and step-up errors, see [Authentication](../AUTHENTICATION.md#refusals).
