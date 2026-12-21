<!-- review:unreviewed -->
# Institutional sign-in

This page explains how tenants connect identity federations via [OpenID Connect](https://openid.net/developers/how-connect-works/), provision accounts, and enforce institutional sign-in.

### TL;DR

Institutions sign members in through an OIDC identity federation (`sso`), starting with SURFconext. Each tenant trusts an institution via an SSO connection, which can auto-provision accounts and memberships on first sign-in and optionally require linked users to sign in only through that institution.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Federation** | An OIDC identity federation declared in `appConfig.federations` (public metadata), with deployment client ID and secret in `SSO_<KEY>_CLIENT_ID` and `SSO_<KEY>_CLIENT_SECRET`. |
| **SSO connection** | A tenant's trust in one institution: its federation, domains, identity providers (IdPs), status, and `jitProvisioning` (off by default). Stays `pending` until activated by the institution. Sessions and OAuth grants created through it work only while active. Each domain belongs to one SSO connection. |
| **Entry URL** | The institution link `/auth/sso/:connectionId`, routing directly to its IdPs. Starting from the federation root instead displays the federation's IdP picker. |
| **Callback URL** | One shared redirect URI registered at every federation. |

## Signing in

At the callback, the verified OIDC assertion starts an independent app session:

- **Active SSO connection:** An active SSO connection must accept the asserted institution.
- **Identity key:** Bound to the federation and OIDC `sub` claim.
- **New accounts:** First sign-in creates an account only when `jitProvisioning` is enabled or a pending invitation exists.

An asserted email address is marked verified only when the federation vouches for institutional mailboxes and the address matches a domain (or subdomain) listed on the SSO connection. Accounts whose addresses can use arbitrary domains (such as eduID) do not verify addresses this way.

When `jitProvisioning` is enabled and tenant member seats remain, signing in (or linking the institutional identity from an existing account) adds the user to the tenant's organization at its least-privileged role ([Permissions](../PERMISSIONS.md#the-policy-consulted)). That role is assigned once and never overwritten by later sign-ins. When the institution asserts a new verified email address, it is added to the account.

## Existing accounts

To prevent silent account takeover, institutional sign-in is rejected for:

- users who signed up before their institution was connected
- users whose OIDC subject identifier changed at the institution
- users whose SSO connection was deleted and recreated
- first-time sign-ins carrying an unverified email address

The error page then offers a recovery link: a magic link emailed to the asserted address, gated behind the completed institutional sign-in. Opening the link loads the account page to link the institutional identity. The address never travels in a URL.

## Tenant sign-in rules

SSO appears on the entry, sign-in, and account pages. System admins manage SSO connections and tenant sign-in rules in the tenant sheet.

`tenantGuard` enforces `tenants.authMethods` (an empty list allows all enabled methods). For any user with an identity through the tenant's SSO connection:

- **Allowed method required:** Requests must use a method listed in `tenants.authMethods`.
- **Matching SSO connection:** Sessions record their federation and SSO connection; federated sign-in satisfies a tenant only through that tenant's own SSO connection.
- **OAuth access tokens:** Inherit the auth method and SSO connection of the consenting session.

Non-compliant requests return `403 sso_required` with the SSO connection, prompting the user to sign in through their institution. External users without an identity on that SSO connection are unaffected. Updating `tenants.authMethods` closes open SSE streams for the tenant's organization so clients reconnect under the new rules.

On user-level routes, memberships from a tenant that rejects the current session are excluded: the menu hides the tenant, and its members and notifications are omitted (the account page still lists the linked institutional identity).

When an active tenant excludes `magic`, email addresses verified through its SSO connection inherit that restriction for magic links:

- No magic link is sent; instead, the user receives an email directing them to institutional sign-in.
- The endpoint returns `204` like any other address, returning `sso_required` only to browsers that previously signed in to that account.
- Other auth methods and email addresses on the account remain usable, and the recovery link above is exempt.

## Production runbook

Each app registers two SURFconext entities: a test entity (used in all non-production modes, with an IdP whitelist such as SURF's Test IdP) and a production entity. To move to production:

- **Agreement:** Sign SURF's Connection Agreement (free and open to non-members) or obtain a member institution's sponsorship.
- **GDPR:** Complete SURF's GDPR questionnaire and provide your privacy policy URL.
- **Privacy page:** Confirm the privacy page lists SURFconext and the attributes released by institutions (displayed automatically when `sso` and `surfconext` are enabled).
- **Production entity:** Request it with a **persistent** subject type and register production's callback URL.
- **Runtime secrets:** Configure `SSO_SURFCONEXT_CLIENT_ID` and `SSO_SURFCONEXT_CLIENT_SECRET` in production.
- **Activate SSO connections:** Once an institution enables the app at SURFconext, a system admin sets its SSO connection to active.

Both entities must use a persistent subject type. SURFconext's form defaults to transient, which issues a new OIDC `sub` on every sign-in and prevents matching existing identities.

Never recreate the production client. A new client ID changes every user's `sub`, breaking all linked identities across every connected institution. Affected users are rejected as [existing accounts](#existing-accounts) and must re-link via the recovery link.
