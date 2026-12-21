<!-- review:unreviewed -->
# Refusals

This page lists the answer each refused request gets on a tenant, a channel, a row or a person, and why.

### TL;DR

Each situation has one answer: no route, app or test meets two shapes for one cause. No answer confirms an id to a
caller who may not read what it names. A refusal the caller brings about is no fault of the app.

## What an answer carries

A refusal the caller's request or state brings about carries severity `warn` or `info` and no log id. Severity `error` is kept for the app's faults, such as a row that must exist and is gone.

The members an answer names beside its type, such as `resource`, are top-level members of the error body.

## Situations

| Situation | Answer | Why |
| --- | --- | --- |
| The tenant: missing, inactive, none of the actor's, or not an API key's tenant | 403 `forbidden`, `resource: 'tenant'` | A tenant id is no secret: every member knows it, and the one answer only says "not yours" |
| Anything under a tenant the caller may not read, missing and unreadable alike: an organization the tenant does not hold, a channel or product, a home channel named in a list query or a create, an invitation | 404 `not_found` with `entityType` | A 403 would confirm the id. An API key or access token without the scope of a type the route reaches beyond its own gets the same 404, except the home a create names |
| An action denied on a row the caller reads, a create its home denies, or a bulk call where nothing is allowed | 403 `forbidden`, `entityType` | The caller already knows the row |
| An API key or access token whose scopes cover none of those the route declares | 403 `forbidden`, `reason: 'insufficient_scope'`, `scope` | The answer confirms no id: the refusal comes before any row is loaded |
| A channel's members or invitations, or an invite, for a caller whose roles do not read that channel's people | 403 `forbidden`, `entityType: 'user'` | The caller reads the channel: the answer names what it may not read |
| A write in an archived channel, or into one | 403 `channel_archived` with `entityType` | The caller reads the channel: the answer names the state that refuses, not the id |
| A role above the caller's on the channel: assigned, or held by the member or service account acted on | 403 `forbidden`, `reason: 'role_exceeds_actor'`, `role` | The caller may act on the channel: the answer names the role it may not hand out |
| A list option the caller may not use, such as another user's role filter | 403 `forbidden`, `reason` | Refused, never dropped: a dropped option answers a narrower question with the wider list |
| Another user the caller does not see, missing and unseen alike | 403 `forbidden`, `entityType: 'user'` | One answer hides existence, as a 404 would |
| A channel slug another channel of the same type holds in the tenant | `slug_exists` from create and rename. The slug check answers 409 taken, 204 free | A slug is unique inside its tenant alone, which every channel URL names. No answer tells one tenant another's channel names |

The answers of a sign-in, a token, a quota and a step-up are in [Authentication](../AUTHENTICATION.md#refusals).
