<!-- review:unreviewed -->
# Interoperability

This page explains how other software reaches your app through [OpenAPI](https://spec.openapis.org/oas/v3.1.0), [OAuth 2.1](https://oauth.net/2.1/), [MCP](https://modelcontextprotocol.io) and [LTI](https://www.1edtech.org/standards/lti), and which open standards the template follows.

### TL;DR

Other systems reach your app through standards they already speak: a client generated from OpenAPI, an AI assistant over MCP, a learning platform over LTI. Every caller is an actor with role bindings the permission engine understands, and access scopes may narrow what those bindings allow.

## Identity

An actor is who a request acts as, a row in `actors`: a user or a service account. A person without an account signs in as an [anonymous user](./ANONYMOUS_SESSIONS.md), never as a third kind, since every writer reference on the wire embeds an `ActorRef`.

A person's sign-in rests on three standards:

| Standard | Where it applies | How far |
| --- | --- | --- |
| [OpenID Connect](https://openid.net/developers/how-connect-works/) | Institution sign-in through a federation | In full |
| [WebAuthn](https://www.w3.org/TR/webauthn/) | Passkeys, as the first or the second factor | In full |
| [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238) | Authenticator apps (TOTP) | In full |

A service account is how software acts in one tenant: it holds role bindings like a member does. "Create API key" in organization settings makes one, named after the API key, as a member of the organization. Creating or managing one takes `update` on the organization. An API key works only while the person who created it could still create it: once they are demoted or leave, it stops, and the organization's remaining admins roll it to keep the software running.

A service account is disabled, never deleted. The rows it wrote keep pointing at it. A row's provenance is its writer actor, and no table carries a provenance column.

## Authorization

An API key or access token acts with its actor's role bindings, narrowed by its scopes and bounded by the tenant's quotas. Routes open to machines take an API key or an access token. No API key or access token reaches an account-security route: it takes only a session that recently proved its user.

A request without valid proof is refused with a `WWW-Authenticate` challenge that names the tenant's metadata. That metadata names a prefix of the request URL, not the request URL itself, since the REST API's resource identifier is the tenant URL.

| Standard | Where it applies | How far |
| --- | --- | --- |
| [OAuth 2.1](https://oauth.net/2.1/) | The app's own authorization server | In full |
| [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636) | PKCE on every authorization code | In full |
| [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414) and [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) | The server and resource metadata a client discovers | In full |
| [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707) | An access token names one tenant's API or one organization's MCP endpoint | In full |
| [Client ID Metadata Document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/), IETF draft | An MCP client names itself by the URL of its metadata | In full; registration by RFC 7591 is not served |

### API keys

An API key is a service account's proof, shown once, at creation. Only its hash is stored. It travels as `Authorization: Bearer <key>` or `x-api-key`. The tenant in the URL must be the API key's own, and a request that carries a browser `Origin` is refused, since API keys are for servers.

An API key can expire, be rolled or be revoked. After a roll the old API key keeps working for an overlap window. Your app can add other roles or several API keys per account on the same routes.

### Access tokens

An access token lets a client act for a person, or as itself. The app is its own authorization server, on the same origin under `/oauth` ([OAuth](./OAUTH.md)). A person consents on a screen that names the client and the scopes it asks for. The resulting access token acts as that person in one tenant, masked by those scopes. People revoke their consents in their account settings.

A service account gets an access token from its API key through `client_credentials`, and an installed LTI tool with an assertion signed by the signing key it registered. These two act as themselves: no person consents, and their own bindings and scopes decide.

Access tokens are signed JWTs, each for one tenant's API resource: that tenant's REST API, or one organization's MCP endpoint. An access token never crosses tenants. Inside its tenant:

- **An access token for a tenant's API** also works at the MCP endpoint.
- **An access token for an organization's MCP endpoint** also works on that organization's REST routes, since its MCP tools run through them.
- **An installed LTI tool's access token** works only on the routes for installed LTI tools.

An access token never travels to another resource server: an MCP tool call runs its REST route in the same process. An access token's next request sees a revoked grant or API key and any membership change.

### Access scopes

Access scopes narrow an API key or access token: every entity type with a policy has `<type>:read` and `<type>:write`, and `write` implies `read`. People have `user:read` alone, which only an installed LTI tool can be given, and an API key or access token whose scopes leave it out reads no one. A scope masks the actor's bindings in every permission check:

- **Narrowing only:** an API key or access token holding `attachment:read` reads what its role reads, nothing else.
- **Route scope:** every route an API key or access token reaches declares a scope, or a list it takes any one of. A scoped API key or access token gets the counts of the types its scopes read, and member counts only with `user:read`.
- **Unknown scope:** fails closed.
- **No mask:** only a session is unmasked. An API key issued with `scopes: 'all'` holds every scope there is at issue, and an entity type added later needs a new API key. An API key always states its scopes, and a rolled API key keeps those of the one it replaces, with its expiry.
- **REST refusal:** a route outside the scopes answers 403 `forbidden` with `reason: 'insufficient_scope'` and the route's `scope`. Any other check answers as for an actor without the permission. Neither carries an `insufficient_scope` challenge.
- **MCP refusal:** names the scope to step up to.
- **One list:** the same ids appear in the OpenAPI `oauth2` scheme, discovery documents and the consent screen.

### Quotas and limits

Tenant restrictions cap the active service accounts and API keys a tenant holds. Machine calls pass a per-second burst limit, and some routes also spend an hourly points budget whose size the tenant restrictions set. Each actor has its own limit and budget: an app acting on a person's consent spends that person's budget.

## API

| Standard | Where it applies | How far |
| --- | --- | --- |
| [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) | One document describes every route and generates the SDK and the API docs | In full |
| [aep.dev](https://aep.dev) | Resource names, standard methods, custom methods and page tokens | As far as an offline-first app allows |
| [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110) | `ETag`, `If-Match` and `If-None-Match` on a single channel or product | In full |
| [RFC 7396](https://www.rfc-editor.org/rfc/rfc7396) | A `PATCH` is a merge patch | Channels; a product update sends field operations |
| [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) | Every error body | In full |
| [RateLimit header fields](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/), IETF draft | What a rate-limit budget has left | Reads |
| [MCP](https://modelcontextprotocol.io) | One endpoint per organization | In full |

### The REST API

The REST API is the API the app's own frontend uses, and the API docs show every route's shape, status codes and limits.

Four behaviors hold across the API, and a client codes against them:

- **Concurrency.** A single channel or product answers with a strong `ETag`. A write that sends it back in `If-Match` applies only while nothing changed the entity since, else the API answers 412 `precondition_failed`. A write that changes nothing keeps the tag. A `GET` with `If-None-Match` answers 304 while the tag holds. A batch takes no `If-Match`.
- **Paging.** A list answers a page with a `nextPageToken` while more follow, passed back as `pageToken`. A page token is opaque and bound to its list; an altered one is refused as `invalid_page_token`.
- **Mirroring.** Range fetches with `afterSeq` and `untilSeq` return products in sync order, a chunk at a time, deletions as tombstones. A first fetch starts at `afterSeq` -9007199254740991, which also returns the rows not yet sequenced, and each chunk continues from the `seq` of the last row minus 1. After an absence longer than the activity window, a mirror fetches everything again.
- **Updates.** A `PATCH` is a merge patch: a field left out keeps its value and `null` clears it. A client sends the fields it changed, and a product update sends them as field operations.

A create replayed after a lost answer applies once: a product's create takes the UUID v7 its client minted. Five creates take no id: a tenant, a service account, an API key, a connection and an LTI resource link. None is queued offline: a person waits for the answer, which for an API key holds its secret, shown once. The server mints their ids. A push subscription has none: a repeat replaces the browser's earlier one.

### The MCP endpoint

Each organization has an MCP endpoint that accepts only access tokens ([MCP](./MCP.md)). A client with no access token is told where the metadata lives and to start with the read scopes. A person consents through the OAuth service, and the client comes back. An MCP tool is a route you opted in.

### Changes to the API

A breaking change to a field ships in a release the changelog marks as breaking. The API accepts the current shape only, which the OpenAPI document shows.

## Embedding

Your app plays both LTI roles: it opens other apps as tabs of a channel, and another app or a learning platform opens it inside its pages ([LTI](./LTI.md)).

On the platform side, an LTI tool installed in the tenant is a service account too. It waits for an admin's approval before it acts. Then it acts on its own, within the scopes the admin gave it: a tab that is on gives it the least privileged role of the tab's own channel, which a launch names as its context.

On the LTI tool side, each LTI platform the app is connected to has a service account in the app. The import of a course's members writes as it.

| Standard | Where it applies | How far |
| --- | --- | --- |
| [LTI 1.3](https://www.1edtech.org/standards/lti) | Both roles: the platform and the LTI tool | Without the grade and deep linking services |
| [LTI Dynamic Registration](https://www.imsglobal.org/spec/lti-dr/v1p0) | Connecting two apps by one pasted address | In full |
| [NRPS](https://www.imsglobal.org/spec/lti-nrps/v2p0) | The members of a context | Without a resource link's members |

## Realtime and files

Live changes, collaborative editing and uploads travel over standard transports.

| Standard | Where it applies | How far |
| --- | --- | --- |
| [Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html) | The live change stream | In full |
| [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455) | The Yjs relay's WebSocket | In full |
| [tus](https://tus.io) | Resumable uploads through Transloadit | In full |

## Messaging

Notifications leave the app through standard push and email.

| Standard | Where it applies | How far |
| --- | --- | --- |
| [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030), [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291) and [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292) | Web Push to each device a user turns it on for | In full |
| [RFC 8058](https://www.rfc-editor.org/rfc/rfc8058) | One-click unsubscribe in an email with an unsubscribe link | In full |

## Links and shares

Every product row holds a link code, which the database draws when the row is created and nothing changes after, and every reader of the row holds it. `/{linkCode}` is the row's short link, the one link a row has: the app opens the row for a signed-in reader of it, and a share opens it to a visitor too ([Row conditions](./PERMISSIONS.md#row-conditions)).

While the row is shared, its link unfurls in a chat with the title, description and image of the row's visitor view, the shape its module mounts with `visitorHandlers`, and sends a browser on to the share's page in the app. A label after the code, such as `/a7`, tells a person which row the link names: nothing checks it, and it opens nothing.

The share's page takes the code from its address's fragment and shows the visitor view the type's frontend module registers. It fetches the row's visitor view with the code, and signs the row's own files: the row itself when it is an attachment, and the attachments that are part of it. A row id without its code opens nothing, and a session adds nothing to what a visitor reads.

Every other code answers one page, whatever the reason, which sends a browser on to the app. There a signed-in reader of the row opens it, from the share's page too, and a visitor meets the sign-in page.

A file URL signed under a share lives 15 minutes at most, and never past the share's end date. One signed just before `~unshare` or a delete opens its file until it expires.

| Standard | Where it applies | How far |
| --- | --- | --- |
| [Open Graph](https://ogp.me/) | The page a shared row's short link answers | Title, description, image and address |

## Data and operations

Ids and telemetry use formats that other tools already read.

| Standard | Where it applies | How far |
| --- | --- | --- |
| [RFC 9562](https://www.rfc-editor.org/rfc/rfc9562) | UUID v7 entity and change ids, minted where the edit is made, the device included | In full |
| [OpenTelemetry](https://opentelemetry.io/) | Traces, metrics and logs over OTLP | In full |
| [W3C Trace Context](https://www.w3.org/TR/trace-context/) | `traceparent` from the browser to the backend, where the app names a DSN | In full |

## Accessibility and agents

The interface follows an accessibility standard, and the repository gives coding agents their instructions in the file they look for.

| Standard | Where it applies | How far |
| --- | --- | --- |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Level AA: the accessibility audit and statement | The conformance report is a draft |
| [AGENTS.md](https://agents.md) | Instructions for coding agents in the repository | In full |
