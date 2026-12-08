---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: marketing/legal, _marketing/legal, sharedDataTypes, subprocessors, accessibilityReview
---

# The legal pages are a template module, and an app's facts live in `legal-config.app.ts`

`frontend/src/modules/marketing/legal/` and its three routes under `_public/_marketing/` were each app's own copies.
The template owns `frontend/src/modules/legal/` and the routes `_public/legal.$subject.tsx`, `legal.index.tsx` and
`accessibility.tsx`. An app deletes its copies and carries each edit of its own over: a fact into
`legal-config.app.ts`, a wording as a marked edit, a design of its own as a pin.

## What & why

The legal texts were app-owned, and a fix in the template's text reached no app. `legal-config.ts` now lists the
template's processors, data rows and retention labels and adds `appSubprocessors`, `appDataTypes` and
`appRetentionRecordLabels` of the app file, which also holds `accessibilityReview`. Transloadit shows by `has.uploads`
and Gleap by `has.chatSupport`. A cross-link between the texts goes to `/legal/<subject>`, and the page keeps its aside
while a text loads.

## Blast radius

Every app. Route generation fails until step 1: the app's old routes and the template's answer the same paths. URLs do
not change. A template text can change at a later upgrade. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Delete `legal.$subject.tsx`, `legal.index.tsx` and `accessibility.tsx` under `frontend/src/routes/_public/_marketing/`.
2. Compare each file of `frontend/src/modules/marketing/legal/` with the template's file of that name in `frontend/src/modules/legal/`, then delete the folder.
3. Move the app's own processors, data rows and retention labels to `appSubprocessors`, `appDataTypes` and `appRetentionRecordLabels`: they add to the template's rows.
4. An edit of a template row gives way to the template's row or stays as a marked edit in `legal-config.ts`.
5. Move the app's `accessibilityReview` to `legal-config.app.ts`.
6. Carry a wording of the app's own into the template's text as a marked edit, and move `lastUpdated` of a text that changed.
7. Pin `legal-page.tsx` where the app's page is a design of its own or `marketing/layout.tsx` exports no `MarketingLayout`.
8. Pin `legal-aside.tsx` where the app's is a design of its own, delete `frontend/src/modules/legal/stories/` and add it to `ignored`.
9. Rewrite imports of `~/modules/marketing/legal/` to `~/modules/legal/`, and the route id `/_public/_marketing/legal/$subject` to `/_public/legal/$subject`.
10. Run `pnpm generate:routes`.

## Verify

```sh
pnpm check
```

Open `/legal/privacy`, `/legal/terms` and `/accessibility`. Each shows the app's facts. The processors table lists the
services the app uses, Transloadit and Gleap only with their features on. "Privacy Policy" in the terms opens
`/legal/privacy`.
