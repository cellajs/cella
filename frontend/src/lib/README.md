<!-- review:unreviewed -->
# Frontend Library Notes

`lib/` holds what works for the whole page underneath `query/` and the modules, and imports from neither. Two exceptions: the module registry, which names modules by design, and `monitoring`, which reads the user's id. Its files by group:

- Boot side effects: `zod-config`, `history-bind`, `embedded-context`, `monitoring` and `i18n`, in the order `main.tsx` imports them. A file is imported for its side effect when its work must run before other modules evaluate. Work that needs only the document is an `init*()` call in the `main.tsx` body: `input-modality` here, which modules read, and the rest in `modules/shell/`.
- How the page was loaded: `embedded-context`, in an LTI platform's frame, and `memory-boot`, which keeps nothing on the device.
- The API transport: `api-client`, `api` (its errors), `get-error-info` (their texts), `connectivity`, `server-down-store`, `rate-limits` and `own-writes`.
- The release update: `sw`, `sw-messages`, `app-update` and `idle-takeover`.
- Telemetry: `monitoring`.
- i18n: `i18n`, `i18n-locales` and `form-error-message`.
- The module registry: `module`, `entity-modules` and `placements`.
- Routes: `boundary`, the layout around a failed route.

## Observability

With a DSN, `monitoring.ts` sends errors and one session per page load to it through Sentry's browser SDK, in the Sentry envelope protocol any compatible receiver accepts. It names the signed-in user by id alone, and an error at any React boundary is unhandled. No span and no web vital leaves the browser.

The mode's config names the DSN (`monitoring.dsn`), and on this machine a portless `localhost` one takes the app's origin. A local page sends nothing until `VITE_MONITORING=true` in `frontend/.env`.

A boot that keeps nothing on the device sends nothing either.

The SDK sends the trace headers of every request to the API and to the authorization server, and `apiFetch` adds the session's id to each one's `baggage`. Without a DSN no request carries a trace.

## History wrappers

`history-bind.ts` must load before monitoring and the router. TanStack History and the monitoring SDK both wrap `history.pushState` and `history.replaceState`, and TanStack can invoke the active replacement detached from `history`. Binding the native methods first keeps every wrapper order receiver-safe and stops navigation from leaving the address bar stale.

## Zod under the CSP

`zod-config.ts` sets zod's `jitless` option. zod decides per object schema, as the schema is built, whether to compile a parser with `new Function`, and probes for that once. The frontend's CSP forbids eval. The probe is then a reported violation on every page load even though zod catches the throw, and `jitless` skips it (parsing stays in plain code, which the CSP forced anyway).

The call must run before `shared` and `sdk` build their schemas: `main.tsx` imports the module first, and the production build puts it in the zod chunk (`vite.config.ts`). Any chunk that imports zod then runs it first.

The other `z.config` call, in `i18n.ts`, sets the message of a field that fails its schema through `form-error-message.ts`.
