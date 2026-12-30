<!-- review:reviewed -->
# LTI

This page covers [LTI 1.3](https://www.1edtech.org/standards/lti): running tools as in your app (**platform** role) and/or embedding your app inside external platforms (**tool** role).

### TL;DR

LTI lets a **platform** open an **LTI tool** inside an iframe, signed in as the same user in the same context. Cella supports both roles (off until enabled), connects apps with one Dynamic Registration URL, and lets you configure context and role mappings in two app-owned files.

## Two roles

| | Platform role | LTI tool role |
| --- | --- | --- |
| Purpose | Hosts approved external tools as tabs inside channels | Runs embedded inside an LMS or another Cella app |
| Enable via | `has.ltiPlatform` (allows framing any HTTPS origin) | `lti` sign-in method + allowed origins in `ltiFrameAncestors` |
| Context mapping | `ltiContextTypes` (channel types exposed as LTI contexts) | `ltiContextChannelType` (platform contexts mapped to channel types or `null`) |
| Services needed | [OAuth service](./OAUTH.md) (signs launches, serves platform endpoints) | API + [jobs service](./JOBS.md) |
| Outbound fetches | Tool JWKS only (stores tool URLs on registration) | Platform setup, JWKS and NRPS |

Outside development, both roles require public HTTPS URLs. Managing connections or installations requires `update` on the organization and, except to disable or delete, recent MFA.

## Registration and approval

Both roles connect via LTI Dynamic Registration using a single pasted URL, scoped to the organization's tenant.

### As an LTI tool

Organization admins generate a short-lived, single-use registration link for the platform admin to paste. The app fetches the platform's configuration, registers itself (requesting user name while `ltiNamedRoles` lists a role, plus email only when `ltiAsksEmail` is set), and stores a per-connection signing key pair rotated on schedule by the jobs service without re-registration.

- **Deployments & contexts:** A connection accepts any deployment signed by its platform so one context stays one channel. A context belongs to the connection that launched it first; re-registering the same platform only takes over contexts after the old connection is deleted.
- **Launch link label:** `ltiLinkLabel` in [lti.app.ts](../../backend/src/lti.app.ts) returns the label registered with the launch link, which platforms show on its tab or navigation link (default: the app's name).
- **Canvas requirement:** Register from Canvas's user-facing domain (not its issuer/sign-in host) and add that same host to `ltiFrameAncestors`.
- **Retries:** Registration links rejected locally (quota, invalid URL) can be retried; once the external platform has been called, a fresh link is required.

### As a platform

An admin pastes the external tool's Dynamic Registration URL, completes its flow, and approves the installation (requiring MFA to register, approve, change, or enable, but not to disable, reject, or delete). An installed LTI tool is a tenant-scoped service account without API keys. Approval grants nothing until scopes are explicitly enabled:

- **Shared personal data:** Choose which requested fields (name, email, picture) release on launches and NRPS. User ID (consistent across tools), role, language, channel name/short name, and organization ID are always sent.
- **Permissions:** Currently NRPS (`member:read` scope) to list context members.
- **Allowed page types:** Which context-enabled channel types may add a tab for this tool.

Disabling a tool or withdrawing a scope or channel type blocks launches immediately and revokes API access on the next request.

## Tabs and launches

### Tabs

Each allowed context channel (plus the organization) can enable at most one tab per approved tool, keeping a stable tab ID for the tool's stored state. Tabs never auto-open as the default landing tab, and archived channels block launches.

Every tab has an **audience** controlling who sees and opens it (checked on list, launch start, and launch):

- **Members:** Only members of the channel (matches whom NRPS exposes).
- **Channel editors:** Anyone with `update` permission on the channel, member or not.

Audience limits who opens the tab, not whom NRPS reads: with `member:read` granted, the tool still reads all channel members.

### Launch flow

1. Platform verifies read access and tab audience, then records a one-use, session-bound launch.
2. Iframe opens the tool's login URL with the login initiation in its query (launch state lives in iframe storage or a platform storage iframe, never cookies).
3. Platform re-verifies access and signs the launch ID token (user, context channel, roles, released fields).
4. Tool verifies the signature and state, provisions or updates the user and channel role, and redirects to `/embed`.
5. Embedded page exchanges the one-use URL code for an in-memory session.

Opening a tab starts a new launch and re-checks standing, unless its frame is still loaded. A pinned frame stays loaded for 10 minutes after the person leaves its tab. A tab they opened in the last 30 days loads ahead once the channel page settles. That launch carries the custom parameter `preload`, and the LTI tool sets nothing up for it.

Login and launch pages can only be framed by their own platform's registered origins.

## The frame

The frame takes the full width of its tab, without padding. The LTI tool decides its height and what scrolls:

| LTI tool | Height | What scrolls |
| --- | --- | --- |
| Pins the frame, as Cella apps do | The browser window's, below the tab bar | The platform's page, which moves the tool's content along |
| Reports its height, as some do for Canvas or Sakai | The reported height | The platform's page |
| Sends nothing | Most of the browser window's | The tool, inside the frame |

A pinned frame stays in view while the platform reserves room for the whole content around it. Sticky headers, centered dialogs and long tables in the tool work as they do outside a frame, because its page never grows past the screen.

The browser stores the height each tab first opened at. The next visit opens at that height while the tool loads.

### Frame messages

Both pages use `postMessage`, in the shape of the 1EdTech Client Side postMessages draft. `lti.capabilities` lists what the platform accepts. A pinned frame and focus view need the `embed.` messages, which are Cella's own ([embedded-messages.ts](../../frontend/src/lib/embedded-messages.ts) holds the fields).

| Message | Sender | Meaning |
| --- | --- | --- |
| `lti.frameResize` | Tool | The height of its content |
| `embed.pin` | Tool | Asks for a pinned frame; the response lists the display modes it may ask for |
| `lti.scroll` | Platform | The position a pinned tool scrolls to |
| `embed.scroll_to` | Tool | It scrolled by itself, to a focused field for example, and the platform follows |
| `embed.request_display_mode` | Tool | `fullscreen` turns on the platform's focus view, `inline` ends it |

- **Focus view:** The platform adds no exit of its own: the tool ends focus view, or the user leaves the tab. A tab opened in a sheet has no focus view.
- **Dark and light:** No message is needed. The frame passes on the platform's mode, and a tool that uses `prefers-color-scheme` follows it live.

## Serving members

As a platform, Cella serves context memberships via [NRPS 2.0](https://www.imsglobal.org/spec/lti-nrps/v2p0) when the tool has `member:read` and the launch includes a context:

1. Launches include the NRPS claim (context membership URL + version `2.0`).
2. The tool exchanges a `private_key_jwt` assertion at `/oauth` for its organization's API token carrying `member:read` ([OAuth](./OAUTH.md#installed-lti-tools)).
3. The token queries the membership URL, returning active members with their user ID, context roles, and released personal fields (paginated via `limit` ≥ 25 and `Link` headers; `role` filter supported; resource-link `rlid` requests rejected).

Tool access is computed dynamically per request from currently enabled tabs: an enabled tab grants the least-privileged role on that context channel only (nothing above or below). Switching off/removing the tab, disabling the tool, withdrawing the channel type, or archiving/deleting the channel revokes that access immediately.

## Contexts and roles

### As an LTI tool

`ltiContextChannelType` in [lti.app.ts](../../backend/src/lti.app.ts) maps platform context types to channel types or `null` (default: course, group, or untyped → organization; others like account navigation → `null`).

- **Channel creation & role sync:** A context's first launch creates its channel, whatever the person's role, with the connection's service account as its creator. Each launch, the first included, gives the person only their mapped role and syncs it up or down with the platform. Unmapped or institution-only roles reject the launch (default: Instructor/Administrator → highest role below the organization; other context roles → lowest).
- **Organization membership & seats:** Provisioned users also join the organization at its lowest role (existing org roles are kept) and consume a tenant seat. Nested-context users see only their context channel ([What members see](./PERMISSIONS.md#what-members-see)).
- **Context-less launches:** Never provision new users. Already-known users from that platform land on the organization's `/embed` page without changing roles or seats.
- **Identity & email:** Users are keyed per `(tenant, platform issuer, sub)`. Email is stored only while `ltiAsksEmail` is enabled (dropped otherwise and cleared on next launch) and never auto-links existing accounts.
- **Names:** `appConfig.ltiNamedRoles` lists the roles whose name the app stores when a platform releases it (default: every role). Anyone else is called "Anonymous", and a stored name stays when a later role keeps none.
- **Expiry:** An account that opens the app only through LTI is deleted with its memberships after `retention.inactiveLtiAccountDays` without activity, unless one of them administers a channel ([Data retention](./DATA_RETENTION.md)). What it wrote stays. Their next launch creates a new account, and so does an import that adds their role while the platform lists them.

### As a platform

[lti.app.ts](../../backend/src/lti.app.ts) also declares which channel types are LTI contexts (`ltiContextTypes`) and maps roles to LIS roles (`ltiRolesFor`) (default: editors → Instructor, readers → Learner; backend startup fails if any non-empty role list lacks a valid LIS role).

Role resolution follows the tab's audience: **members** tabs evaluate only the channel's own membership (ignoring ancestor admin roles), while **editors** tabs use full effective permissions. Institution roles come from organization membership (default: org editors → Administrator; omit if external tools treat institution admins as instructors everywhere).

*Outside education:* Treat Instructor as manager/owner, Learner as participant, and Group as any member channel. Custom LIS roles (`Manager`, `Member`, `Officer`) can be sent alongside teaching roles for broad compatibility, and UI copy customizes via `common.app.json`.

## Reading members

As an LTI tool, Cella imports context members via NRPS before they ever launch. Imports run asynchronously on the [jobs service](./JOBS.md) (throttled per context, triggered by each launch after one containing an NRPS claim), capped by page/person limits and tenant seats. Inactive platform members are skipped, and writes run under an unmanaged connection service account.

- **Security bounds:** Membership URLs must come from a verified launch; pagination stays on the same origin and path; tokens sign with the connection's key for one import only; all requests use the public-HTTPS guarded fetch.
- **Roles left out:** `appConfig.ltiImportedRoles` lists the roles an import adds (default: every role). People of another role get an account at their first launch. Imports still update and end the memberships of people who are members already.
- **Membership removal:** Because the platform owns context membership, later imports remove previously imported channel memberships (and LTI-only, non-admin org seats) when a user is omitted or marked Inactive, keeping their account. Unlaunched accounts with no memberships and deleted connections expire per [Data retention](./DATA_RETENTION.md).
- **Protected memberships:** Imports end only what this context alone gave and an earlier import listed.
- **Safety guardrails:** Imports remove nobody after a partial, failed, unparseable, filtered, or empty read. *Caveat:* a platform that omits a `Link` next-page header looks like end-of-list and drops members beyond that page.

## Embedded pages

Launches land on `/embed` (no app navigation or outbound links; framed only by `ltiFrameAncestors`). The page trades its one-use URL code for an in-memory session secret paired with an HttpOnly browser-key cookie. Neither works without the other.

Embedded sessions are restricted strictly to the launching connection's tenant (never system admin), cap concurrent sessions per user (evicting oldest), and keep queued writes and drafts in tab `sessionStorage` instead of IndexedDB ([Client](./CLIENT.md#the-per-user-database)). A nested context channel opens its own page under `frontend/src/routes/embed/`, or the organization's embedded page when it has none.

An embedded page pins itself when the platform supports it ([The frame](#the-frame)) and follows the platform's dark or light mode over the user's own choice. Inside any other platform, such as Canvas, it scrolls in its own frame and hides its focus view button. Wrap an embedded page in `FocusViewContainer` to let its content fill the width in focus view.

## Limitations

| Case | Behavior |
| --- | --- |
| Launched in a new window (e.g. mobile apps) | Blocked; asks the user to open inside the platform's iframe. |
| Iframe reloaded alone or session expired | In-memory secret is gone; prompts user to reload the host platform page to relaunch. |
| App update deployed | Embedded pages never auto-reload; the update applies on the next launch. |
| Two simultaneous first launches on a new site | Browser-key cookie race; one iframe prompts the user to reopen. |
| Channel archived / org seats full | Existing members can still enter archived or full orgs; new users see an actionable error page. |
| Tool deleted on the external platform | No webhook notifies Cella; an org admin must delete the connection manually. |
| Platform scopes context IDs per deployment | Contexts collide into one channel (LTI Core expects platform-unique IDs, as Canvas and Moodle provide). |

**Not built:** Grade and deep-linking services; NRPS `rlid` or differences links; user-delegated OAuth tokens for installed tools; cookie-based launch state; cross-tenant registrations; `custom` claim role mapping; end-to-end verification against a live deployed Canvas instance.

## Try it locally

Development enables both roles and `pnpm seed` connects two seeded organizations automatically (org 1 as platform, org 2 as approved LTI tool with name release and NRPS enabled). Open org 2's tab inside org 1 to trigger a live embedded launch followed by an async NRPS member import.

[seeds.app.ts](../../backend/scripts/seeds/seeds.app.ts) lists what the seed connects: `ltiTools` holds the tools this app launches, each with the channel type that gets its tab, and `ltiPlatforms` the platforms that launch this app. `pnpm seed lti` adds what a seeded database lacks and leaves an existing connection as it is. A tab opens for newcomers only on a channel type that `ltiContextTypes` of the platform and `ltiContextChannelType` of the tool both map.

### Two apps on one machine

Each app has its own database, and the seed writes only its own half. List each app in the other, with the origin of its main checkout:

```ts
// seeds.app.ts of the platform, on port 3002
export const ltiTools: LtiToolSeed[] = [{ origin: 'http://localhost:3004', name: 'Reader', channelType: 'course' }];

// seeds.app.ts of the LTI tool, on port 3004
export const ltiPlatforms: LtiPlatformSeed[] = [{ origin: 'http://localhost:3002', name: 'Campus' }];
```

Run `pnpm seed lti` in both, in any order. Neither app has to run during the seed, and one that is seeded again still fits the other: both derive the connection's ids from the two origins. A launch needs both stacks running at the same `DEV_PORT_OFFSET`, such as two main checkouts or two testbeds.

---

Learning Tools Interoperability® (LTI®) is a trademark of the 1EdTech® Consortium, Inc. (1edtech.org).
