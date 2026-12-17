<!-- review:unreviewed -->
# Institutional sign-in

This page explains how a tenant connects an institution and what a sign-in through its [OpenID Connect](https://openid.net/developers/how-connect-works/) federation does.

### TL;DR

Institutions sign their members in through an identity federation (`sso`), SURFconext first. A tenant trusts an
institution through a connection. A first sign-in can create the account and its membership. A tenant can require
the people it knows through that connection to sign in this way.

## Vocabulary

| Concept | Meaning |
| --- | --- |
| **Federation** | What institutions sign in through. You declare it in `appConfig.federations` as public metadata, and set this deployment's client there in `SSO_<KEY>_CLIENT_ID` and `SSO_<KEY>_CLIENT_SECRET`. |
| **Connection** | A tenant's trust in one institution: its federation, domains, identity providers (IdPs), status and `jitProvisioning`, off until an admin turns it on. It stays `pending` until the institution activates the app at the federation. A session or an OAuth grant made through it works only while it is active. A domain belongs to one connection. |
| **Entry** | The link an institution shares, `/auth/sso/:connectionId`, sent straight to its IdPs. A start from the federation names none. The federation's own picker then lists the connected institutions. |
| **Callback** | One redirect URI, which you register at every federation. |

## Signing in

At the callback, the institution's assertion becomes a session of the app's own:

- **Connection.** An active connection must accept the institution the claims assert.
- **Identity.** The identity is the federation and its OIDC subject.
- **New account.** A first sign-in creates the account only with the connection's `jitProvisioning` or an invitation.

The institution proves an address only on its own domain or a subdomain of it, and only where the connection lists that exact domain. It does so only where the federation vouches for its institutions' mailboxes, since the federation passes any address an identity provider releases. An eduID account, whose address can have any domain, proves none this way.

With `jitProvisioning` the account becomes a member of the tenant's organization, while the tenant's member limit leaves a seat. A signed-in user can add the institution account as an identity. With `jitProvisioning` that creates the membership too. A changed address the institution proves joins the account's addresses, when the identity is added or at a later sign-in.

## The membership role

You decide the role of a membership an institution sign-in creates, in `backend/src/modules/auth/flows/sso/role-from-claims.app.ts`. This pinned file maps institution claims, such as `eduperson_affiliation`, to your app's organization roles. A role that administers anything gives the highest below it that administers nothing ([Federations](../PERMISSIONS.md#the-policy-consulted)). As shipped, it gives the organization's least privileged role; the organization's `defaultRole` only preselects a form. It is asked once, when the membership is created. Later sign-ins never change a role.

## An existing account

The institution's sign-in is refused for:

- a person who signed up before their institution was connected
- a person whose identifier at the institution changed
- a person whose connection was deleted and created again
- a first sign-in with an address the institution does not prove

The error page then offers a recovery link: a magic link emailed to the asserted address. The link lands on the account page, which offers to add the institution account as an identity. The address never travels in a URL. No one can ask for the link without first signing in at the institution.

## Where SSO shows

SSO shows on the entry page, the authenticate page and the account page. System admins manage connections and the tenant's allowed sign-in methods in the tenant sheet.

## Tenant sign-in methods

`tenantGuard` enforces a tenant's sign-in methods, `tenants.authMethods`, where an empty list allows every enabled method. For a person with an identity through the tenant's connection:

- **Allowed method.** The person must act with an allowed method.
- **Own connection.** The session records the federation and the connection. A federation counts only through the tenant's own connection.
- **Access tokens.** An access token carries the method and connection of the session that consented.

Any other request is refused with `sso_required`. Externals without such an identity are untouched. A change to the sign-in methods ends the open streams on the tenant's organization, and each opens again under the new ones.

Say a tenant allows only its federation and such a person signs in with a passkey. Every request into the tenant answers `sso_required` with the connection, and the error page offers the institution's sign-in.

On a user-level route the tenant's memberships lend a refused session nothing. The menu shows nothing of the tenant, and the person sees none of its people or notifications. The account page still lists the institution their identity came through.

An address proven through a federation inherits the sign-in methods for magic links. While the tenant serves and excludes `magic`:

- No magic link is sent for that address. The account gets an email pointing to its institution's sign-in.
- The request answers 204 as for any address. Only a browser that signed in to that account before gets `sso_required`.
- The user keeps every other method and address.
- The recovery link above is the one exception.

## Production runbook

Each app is a SURFconext service of its own, with two entities at SURF: a test entity, which every mode but production signs in through, and a production entity. To move to production:

- **Agreement.** Sign SURF's Connection Agreement, free and open to non-members, or get a member institution's permission.
- **GDPR.** Answer SURF's GDPR questions and give the URL of your privacy policy.
- **Privacy policy.** Check that the privacy page lists SURFconext and the data an institution passes on. Both show while `sso` is on with the `surfconext` federation.
- **Production entity.** Request it with a persistent subject type, and register production's callback there.
- **Client.** Set its id and secret as production's runtime secrets `SSO_SURFCONEXT_CLIENT_ID` and `SSO_SURFCONEXT_CLIENT_SECRET`.
- **Institutions.** Once an institution has activated the app at SURFconext, a system admin sets its connection active.

Both entities take a persistent subject type. The form defaults to transient, which gives a person a new OIDC subject at every sign-in: no sign-in then finds the identity of the one before. On the test entity, the IdP whitelist holds every identity provider you sign in with, such as SURF's Test IdP.

Never recreate the production client. A new client id gives every person a new `sub`, and every identity of the federation, at each connected institution, then matches no one. Each person's next sign-in is refused as [an existing account](#an-existing-account), and only the recovery link adds their identity again.
