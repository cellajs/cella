<!-- review:reviewed by:flipvanhaaren (2026-12-16, 6a9ff5ef) -->
# Frontend library

`lib/` holds page-wide infrastructure underneath `query/` and feature modules, importing from neither. Two exceptions exist: the module registry, which joins modules to `query/`, and `monitoring`, which reads the signed-in user ID.

Files by group:

- **Boot side effects:** `zod-config`, `history-bind`, `embedded-context`, `monitoring`, and `i18n`, in the exact import order used by `main.tsx`. Files imported for side effects must run before other modules evaluate. Document-only setup uses `init*()` calls in `main.tsx` (`input-modality` here; the rest in `modules/shell/`).
- **Boot context:** `embedded-context` (running inside an LTI platform iframe), `page-visibility` (whether the page is in view, which an embedded page cannot read from `document.hidden`) and `memory-boot` (in-memory mode with no browser storage).
- **API transport:** `api-client`, `api` (error types), `get-error-info` (error messages), `connectivity`, `server-down-store`, `rate-limits`, `own-writes`, and `server-clock`.
- **Telemetry:** `monitoring`.
- **i18n:** `i18n`, `i18n-locales`, and `form-error-message`.
- **Module registry:** `module`, `entity-modules`, and `placements`.
- **Routes:** `boundary` (error layout for failed routes).

## Observability

When a DSN is configured, `monitoring.ts` sends errors, page views and one session per page load through Sentry's browser SDK. It identifies the signed-in user by ID alone, reports errors caught at React boundaries as unhandled, and sends no spans or web vitals.

Mode configuration sets the DSN (`monitoring.dsn`). A portless `localhost` DSN resolves against the current app origin. Local development sends nothing unless `VITE_MONITORING=true` in `frontend/.env`, and memory-only boots (`memory-boot`) never send telemetry.

With a DSN configured, the SDK attaches trace headers to API and authorization-server requests, and `apiFetch` adds the page-load session ID to `baggage`. Without a DSN, no request carries trace headers.

## History wrappers

`history-bind.ts` must load before monitoring and the router. Both TanStack History and the monitoring SDK wrap `history.pushState` and `history.replaceState`, and TanStack can invoke the active wrapper detached from `history`. Binding the native methods first keeps every wrapper receiver-safe and prevents navigation from stalling the address bar.

## Zod under the CSP

`zod-config.ts` enables Zod's `jitless` option. When building object schemas, Zod probes once whether `new Function` is allowed to compile parsers. Because the frontend CSP forbids `eval`, that probe triggers a reported CSP violation on every page load even though Zod catches the error. `jitless` skips the probe and stays in plain JavaScript parsing.

This setup must run before `shared` and `sdk` construct schemas. `main.tsx` imports `zod-config.ts` first, and `vite.config.ts` places it in the Zod chunk so any chunk importing Zod runs it first.

A second `z.config` call in `i18n.ts` formats schema validation errors through `form-error-message.ts`.
