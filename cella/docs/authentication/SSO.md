<!-- review:reviewed -->
# Institutional sign-in

How tenants connect identity federations via [OpenID Connect](https://openid.net/developers/how-connect-works/), provision accounts, and enforce institutional sign-in.

### TL;DR

Institutions sign members in through an OIDC identity federation (`sso`), starting with SURFconext. Each tenant trusts an institution via an SSO connection, which can auto-provision accounts and memberships on first sign-in and optionally require linked users to sign in only through that institution.

## Vocabulary

| Term | Meaning |
| --- | --- |
| **Federation** | An OIDC identity federation in `appConfig.federations` (public metadata), with deployment credentials in `SSO_<KEY>_CLIENT_ID` and `SSO_<KEY>_CLIENT_SECRET`. |
| **SSO connection** | A tenant's trust in one institution: federation, domains (unique per connection), IdPs, status (`pending` until activated), and `jitProvisioning` (off by default). Sessions and OAuth grants work only while active. |
| **Entry URL** | Institution link `/auth/sso/:connectionId` routing directly to its IdPs; the federation root shows the federation's IdP picker. |
| **Callback URL** | One shared redirect URI registered at every federation. |

## Signing in

At the callback, the verified OIDC assertion starts an independent app session (signing out at the institution does not end it):

- **Active connection:** An active SSO connection must accept the asserted institution.
- **Identity key:** Bound to the federation and OIDC `sub` claim.
- **New accounts:** First sign-in creates an account under open registration, with `jitProvisioning` on, or for a pending invitation.

An asserted email address is marked verified only when the federation vouches for institutional mailboxes and the SSO connection lists the address's domain. Arbitrary-domain accounts (such as eduID) do not verify addresses this way.

When `jitProvisioning` is enabled and member seats remain, first sign-in (or linking from an existing account) adds the user to the tenant's organization at its lowest role ([Permissions](../PERMISSIONS.md#the-policy-consulted)). That role is assigned once and never overwritten by later sign-ins. New verified addresses asserted by the institution are added to the account.

## Existing accounts

To prevent silent account takeover, institutional sign-in is rejected for:

- users who signed up before their institution was connected
- users whose OIDC `sub` changed at the institution
- users whose SSO connection was deleted and recreated
- first-time sign-ins carrying an unverified email address

The error page offers a recovery link: a magic link emailed to the asserted address, gated behind the completed institutional sign-in (the address never travels in a URL). Opening it loads the account page to link the institutional identity. For an address the institution does not prove, the response is the same whether or not an account holds it.

## Tenant sign-in rules

System admins manage SSO connections and `tenants.authMethods` (empty allows all enabled methods) in the tenant sheet. `tenantGuard` enforces `tenants.authMethods` for any user linked to that tenant's SSO connection (external users are unaffected):

- **Allowed method and matching connection:** Requests must use a listed method, and federated sign-in satisfies a tenant only through that tenant's own SSO connection.
- **OAuth access tokens:** Inherit the auth method and SSO connection of the consenting session.
- **Non-compliant requests:** Return `403 sso_required` with the SSO connection. On user-level routes, memberships from rejecting tenants are hidden from menus, member lists, and notifications. Updating `tenants.authMethods` closes open org SSE streams so clients reconnect under the new rules.

When an active tenant excludes `magic`, addresses verified through its SSO connection cannot request magic links. Instead, the user receives an email pointing to institutional sign-in (the endpoint returns `204` to unrecognized browsers and `sso_required` only to recognized browsers). Other auth methods, other email addresses, and the recovery link remain usable.

## SURFconext setup

Each app registers two SURFconext entities: a test entity (all non-production modes, with an IdP whitelist such as SURF's Test IdP) and a production entity (requires SURF's Connection Agreement or member sponsorship, GDPR questionnaire, privacy policy URL, and `SSO_SURFCONEXT_CLIENT_ID`/`SSO_SURFCONEXT_CLIENT_SECRET` in production). Once an institution enables the app at SURFconext, a system admin activates its SSO connection.

**Critical requirements:**

- **Persistent subject type:** Both entities must request a **persistent** subject type. SURFconext's form defaults to transient, which issues a new OIDC `sub` on every sign-in and prevents matching accounts.
- **Never recreate the production client:** A new client ID changes every user's `sub`, breaking all linked identities across every connected institution (affected users must re-link via the recovery link under [Existing accounts](#existing-accounts)).
