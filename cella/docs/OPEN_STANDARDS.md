<!-- review:unreviewed -->
# Open standards

This page summarizes the open standards and RFCs Cella implements across authentication, APIs, realtime sync, messaging, observability, and accessibility.

## Identity and authorization

| Standard | Where it applies | Coverage |
| --- | --- | --- |
| [OpenID Connect](https://openid.net/developers/how-connect-works/) | Institution SSO through a federation ([Authentication](./AUTHENTICATION.md)) | Full |
| [WebAuthn](https://www.w3.org/TR/webauthn/) | Passkeys as first or second factor | Full |
| [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238) | Authenticator apps (TOTP) | Full |
| [OAuth 2.1](https://oauth.net/2.1/) | Built-in authorization server ([OAuth](./OAUTH.md)) | Full |
| [RFC 7636](https://www.rfc-editor.org/rfc/rfc7636) | PKCE on every authorization code | Full |
| [RFC 8414](https://www.rfc-editor.org/rfc/rfc8414) & [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) | Authorization server and protected-resource discovery metadata | Full |
| [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707) | Resource indicators scoping access tokens to one tenant API or org MCP endpoint | Full |
| [Client ID Metadata Document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/) (IETF draft) | MCP clients identify themselves by HTTPS metadata URL | Full (RFC 7591 dynamic registration is not served) |

## APIs and embedding

| Standard | Where it applies | Coverage |
| --- | --- | --- |
| [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0) | Single spec describing every route, generating the typed SDK and API docs | Full |
| [aep.dev](https://aep.dev) | Resource paths, standard/custom methods, and opaque page tokens ([Interoperability](./INTEROPERABILITY.md#the-rest-api)) | As far as an offline-first app allows |
| [RFC 9110](https://www.rfc-editor.org/rfc/rfc9110) | `ETag`, `If-Match`, and `If-None-Match` on single channels and products | Full |
| [RFC 7396](https://www.rfc-editor.org/rfc/rfc7396) | JSON Merge Patch on `PATCH` | Channels (products send field operations) |
| [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) | Problem Details error responses | Full |
| [RateLimit header fields](https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/) (IETF draft) | Remaining rate-limit budget headers | Read endpoints |
| [MCP](https://modelcontextprotocol.io) | One Model Context Protocol endpoint per organization ([MCP](./MCP.md)) | Full (Streamable HTTP JSON-RPC; no server-initiated streams yet) |
| [LTI 1.3](https://www.1edtech.org/standards/lti) | Both platform and tool roles ([LTI](./LTI.md)) | Without grade and deep-linking services |
| [LTI Dynamic Registration](https://www.imsglobal.org/spec/lti-dr/v1p0) | Connecting two apps via one pasted URL | Full |
| [NRPS 2.0](https://www.imsglobal.org/spec/lti-nrps/v2p0) | Reading and serving context memberships | Without resource-link members (`rlid`) |

## Realtime, messaging, and sharing

| Standard | Where it applies | Coverage |
| --- | --- | --- |
| [Server-Sent Events](https://html.spec.whatwg.org/multipage/server-sent-events.html) | Live sync stream ([Sync engine](./SYNC_ENGINE.md)) | Full |
| [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455) | Collaborative editing over [Yjs relay](../../yjs/README.md) WebSockets | Full |
| [tus](https://tus.io) | Resumable file uploads via Transloadit | Full |
| [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030), [8291](https://www.rfc-editor.org/rfc/rfc8291), [8292](https://www.rfc-editor.org/rfc/rfc8292) | Web Push notifications to opted-in devices | Full |
| [RFC 8058](https://www.rfc-editor.org/rfc/rfc8058) | One-click email unsubscribe headers | Full |
| [Open Graph](https://ogp.me/) | Preview cards for shared product short links ([Links and shares](./INTEROPERABILITY.md#links-and-shares)) | Title, description, image, and URL |

## Data, operations, and accessibility

| Standard | Where it applies | Coverage |
| --- | --- | --- |
| [RFC 9562](https://www.rfc-editor.org/rfc/rfc9562) | UUID v7 entity and change IDs minted where edits occur (including client devices) | Full |
| [OpenTelemetry](https://opentelemetry.io/) | Traces, metrics, and logs over OTLP ([Observability](./OTEL.md)) | Full |
| [W3C Trace Context](https://www.w3.org/TR/trace-context/) | `traceparent` propagation from browser to backend | Full |
| [WCAG 2.2](https://www.w3.org/TR/WCAG22/) | Level AA accessibility audit and statement | Conformance report is a draft |
| [AGENTS.md](https://agents.md) | Repository instructions for coding agents | Full |
