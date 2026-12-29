<!-- review:reviewed -->
# OAuth

This page covers the built-in [OAuth 2.1](https://oauth.net/2.1/) authorization server (`/oauth`). It issues access tokens for the REST API and MCP.

### TL;DR

Users grant scoped consent to clients on `/auth/consent`, producing single-tenant access tokens that act on their behalf. Service accounts obtain tokens via `client_credentials` with an API key, and installed LTI tools via signed assertions. The service runs `node-oidc-provider` on the app origin, stores keys and payloads in Postgres, and guards verify JWTs locally.

## How it fits

```text
MCP client / registered app
        │  authorization_code + PKCE (user)  or  client_credentials (service account, LTI tool)
        ▼
OAuth service  (/oauth/*)
  ├─ discovery, authorize, PAR, token, revocation, JWKS
  ├─ interaction routes rendered by the app at /auth/consent
  ├─ LTI platform routes (has.ltiPlatform): config, registration, launch
  └─ Postgres store: oauth_clients, oidc_payloads, signing_keys
        │
        ▼
access token (RS256 JWT, one tenant, one API resource)
        │
        ▼
REST API (machineGuard / actorGuard)   MCP endpoint (tokenGuard)
```

The reverse proxy routes `/oauth/*` to this service on the app origin (`pnpm dev` starts it beside the API). It is an authorization server, not an identity provider: it issues no OIDC ID tokens to OAuth clients (only LTI launch ID tokens).

## Clients and consent

| Client | Identified by | Authenticates with | Consent |
| --- | --- | --- | --- |
| MCP client (Claude Desktop, VS Code) | HTTPS Client ID Metadata Document URL | Public client (PKCE) | User consent (if tenant allows unregistered clients: dev or system admin opt-in only) |
| Registered app | Row in `oauth_clients` | Client secret (or public + PKCE) | User consent (when installed in tenant) |
| Service account | Account ID | Active API key as secret (caps token scopes) | None (`client_credentials`) |
| Installed LTI tool | Registration `client_id` | `private_key_jwt` signed with registered JWKS | Admin approval (`client_credentials`, within approved scopes) |

RFC 7591 dynamic client registration is not supported; clients must use a Client ID Metadata Document or a registered `oauth_clients` entry.

- **Consent & policy checks:** `/auth/consent` displays the client identity (registered name/logo or metadata host), redirect URI host, tenant/organization, and requested scopes. The server enforces membership and grant policy on consent, every code exchange, and every refresh. Rejected grants are deleted along with all their tokens. Each grant covers one organization: consenting for a second one creates a second grant. A client with an `http` loopback redirect URI may use any port, is asked for consent every time, and the page warns that any program on the computer can present itself as it.
- **Revocation:** Users manage and revoke grants under Authorized apps in account settings; deleting an account removes all grants.
- **Shared-computer isolation:** The provider's browser session skips re-consent only when the active app session belongs to the same user. Signing out, ending other sessions, or enabling MFA clears provider sessions without revoking existing grants or refresh tokens.

### Installed LTI tools

Each approved LTI tool has a tenant-private row in `oauth_clients` and uses the token endpoint only (no interactive authorization; see [LTI](./LTI.md) for registration, approval, and launch flows). The service fetches the tool's JWKS through the guarded public-HTTPS fetch and maps LTI service scopes (such as NRPS) to app scopes (`member:read`) in the JWT while returning the service scope in the token response.

`private_key_jwt` assertions must pass four checks:

- **Single-use:** Replay of a `jti` is rejected.
- **Short-lived:** Must expire within 5 minutes.
- **Exact audience:** One string (or single-element array) matching the published issuer or token endpoint URL.
- **Exact public host:** Mismatched host headers or proxy URLs are rejected.

## Tokens and storage

Every access token is scoped to one organization's API resource (`RFC 8707`): `<apiUrl>/organizations/<org>` or `<mcpUrl>/organizations/<org>/mcp` (other targets or missing targets fail with `invalid_target`; installed LTI tools omit `resource` and receive their organization's API token).

| Component | Details |
| --- | --- |
| Grant types | `authorization_code` (PKCE required), `refresh_token` (rotated), `client_credentials` (service accounts and LTI tools only) |
| Access token | RS256 JWT bearer token, 1-hour lifetime |
| Refresh token & grant | 30-day lifetime; refresh tokens rotate on use |
| Scopes | App access scopes (`attachment:read`, …), never `openid` |

- **Immediate revocation:** Guards verify the backing grant, API key, or LTI installation (and current memberships) on every request. Revocations take effect immediately across all processes; other user-row policy changes propagate within seconds.
- **Hashed single-use payloads:** `oidc_payloads` stores authorization codes and refresh tokens as hashes only. Reusing a spent code or refresh token is treated as replay and revokes the entire grant and all its tokens.

## Keystore

`signing_keys` stores encrypted RS256 key pairs (`current`, `next`, `previous`) that rotate automatically without restarts. For rotation timing and leaked-key recovery, see [Signing key rotation](./deployment/RUNBOOKS.md#signing-key-rotation).

## Operational constraints

- **Same origin required:** Discovery, consent, and interaction cookies assume `/oauth` shares the app origin.
- **Discovery paths:** Metadata is served under `/oauth/.well-known/` and the RFC 8414 root path (including OpenID discovery for MCP clients, even though `openid` scope is rejected).
- **Database role:** Needs `runtime_role` to read sessions and memberships directly; client configs are read per request so disabled accounts and redirect URI changes apply immediately.
- **Fetch budget:** Metadata URL fetches are rate-limited per IP.
