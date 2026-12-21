<!-- review:unreviewed -->
# Anonymous sessions

This page explains unproven anonymous accounts, how server flows mint their sessions, which routes they can access, and when they are deleted.

### TL;DR

Server flows such as demos let people use the app without verifying an email address by creating an anonymous account and minting a bounded anonymous session. These sessions reach only their assigned tenants and explicitly opted-in account routes. Accounts are deleted on sign-out or when their last tenant is removed.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Anonymous account** | An unproven account with no verified email address, no sign-in method, and no tie to a real person |
| **Anonymous session** | The sole session able to sign an anonymous account in, minted by the creating server flow with a fixed expiry |
| **Visitor** | An unauthenticated request with no actor (`{ visitor: true }` in the permission engine) |
| **Demo** | The throwaway tenant kind and feature |
| *Guest* | UI display label used by demos only |

## Minting

The template ships demos as the built-in anonymous flow ([Tenant kinds](./MULTI_TENANCY.md#tenant-kinds)). Apps can add custom flows such as try-before-signup or kiosk modes.

Server-only helpers live in `backend/src/modules/auth/core/anonymous/anonymous-account.ts`:

- `insertAnonymousUser(ctx, { id, name, slug })`: inserts a `users` row with an unroutable placeholder address (`<id>@anonymous.invalid`) and no `emails` row.
- `startAnonymousSession(ctx, user, { expiresAt })`: signs the browser in with auth method `anonymous` until `expiresAt` (at most 7 days; demos match their tenant expiry).

`createDemo` (`tenants/operations/create-demo.ts`) provides the reference implementation: one transaction creates the anonymous account, a `demo` tenant, its organization, and the membership, then runs `organization.created` handlers.

First-time [LTI](./LTI.md) launches also call `insertAnonymousUser` alongside an `lti` identity. Because they have no verified email address, the API marks them `isAnonymous` and enforces the same route restrictions below on `lti` embedded sessions.

## API representation

The API never exposes placeholder addresses: `User.email` and `UserBase.email` return the verified email address or `null`, paired with `User.isAnonymous`. Backend handlers returning users must load them via `findServedUserById` (or `memberSelect` for member lists).

Frontend code checks `isAnonymous` rather than email strings and treats `null` emails as absent (no `mailto:` links, prefilled email fields, or invitations).

## Route restrictions

An anonymous account holds memberships only in the tenants its flow assigned, enforced by `tenantGuard`.

Every authenticated non-tenant route (using `userGuard` without `tenantGuard`) rejects anonymous and `lti` sessions with `403 anonymous_session_restricted` unless the route declares `xAnonymous: true` (documented as `x-anonymous`), regardless of subsequent guards.

New routes are rejected by default. Follow this opt-in rule:

- **Allow** read-only account endpoints that return safe self-scoped or empty data (`getMe`, `listMyMemberships`, SSE stream, notifications).
- **Reject** actions that collect data, send email, link identities, or register push endpoints (invitations, `createTenant`, push subscriptions, `deleteMe`).

Regardless of route opt-ins, accounts without a verified email address cannot receive or accept invitations (`isProvenAccount`, `403 anonymous_account`).

## Lifecycle and limits

Anonymous sessions end at expiry or sign-out. Signing out deletes the anonymous account immediately because nothing can sign it back in. Otherwise, `removeDueTenants` deletes any anonymous account (or email-less app fixture account) left without memberships when its last tenant is removed.

Account deletion never deletes an organization and is blocked while the account is the last organization admin. Demo sign-out therefore deletes the demo organization first (running `organization.deleted` handlers). Custom flows that make an anonymous account an organization admin must clean up their organization the same way.

Each minting flow enforces its own limits (demos combine `appConfig.demo.perDay`, a per-IP limiter, and bot protection). Anonymous sessions and accounts without memberships share a 10% cap on total SSE stream capacity so throwaway sessions cannot crowd out regular members.

## Converting accounts

The template does not ship account conversion (demos remain throwaway by design), but the data model supports "sign up to keep your work" flows. Verifying an email address on an anonymous account (inserting an `emails` row through standard verification and issuing a fresh session) sets `isAnonymous` to `false` while preserving all created data.
