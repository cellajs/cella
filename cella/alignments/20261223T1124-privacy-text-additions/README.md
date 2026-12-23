---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# An app adds paragraphs and sections to the privacy text through `appPrivacyText`

Every app adds `export const appPrivacyText: AppPrivacyText[] = [];` to its `legal-config.app.ts`. An app that edited
`privacy-text.tsx` or the privacy sections of `legal-config.ts` moves its own paragraphs into `appPrivacyText` and takes
upstream's copy of both files.

## What & why

`legal-config.app.ts` gains `appPrivacyText`: each entry adds paragraphs to the end of a privacy section
(`{ section, paragraphs }`) or a section after one of the template's (`{ after, id, label, paragraphs }`). No entry
replaces or removes a template sentence, so every template change to the text reaches the app. The template text also
describes monitoring reports, a demo's session cookie, "your IP address" as a hash and who shares a nested channel.

## Blast radius

Every app: its own `legal-config.app.ts` lacks the export, so the typecheck fails until it is added. tracy, raak and
projectcampus edited `privacy-text.tsx` and get a conflict there. No database, wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `frontend/src/modules/legal/legal-config.app.ts`: add `AppPrivacyText` to the `legal-types` import and `export const appPrivacyText: AppPrivacyText[] = [];`.
2. tracy: move the three paragraphs of the `monitored-apps` section into `appPrivacyText` (template strings in place of JSX values), as below.
3. tracy: take upstream's `privacy-text.tsx` and `legal-config.ts`: the template states the monitoring paragraph with the role and "your IP address", and the added section covers the overview's telemetry clause.
4. raak: move the capture extension paragraph and the demo's share link sentence into `appPrivacyText`, as below, then take upstream's `privacy-text.tsx` (the template keeps the demo's session cookie clause).
5. projectcampus: take upstream's `privacy-text.tsx`: the template lists who shares a course, section or project, from the hierarchy and the app's labels.

   ```ts
   // tracy
   export const appPrivacyText: AppPrivacyText[] = [
     {
       after: 'how-we-use-data',
       id: 'monitored-apps',
       label: 'Monitored apps',
       paragraphs: [
         `When your organization connects an app to ${appConfig.name}, the app's browsers and servers send us their errors, …`,
         `Of a person who uses a monitored app, ${appConfig.name} keeps the id the app gives them. …`,
         `Errors, sessions, records of requests and logs are kept for ${appConfig.retention.telemetryDays} days, …`,
       ],
     },
   ];

   // raak
   export const appPrivacyText: AppPrivacyText[] = [
     {
       section: 'how-we-use-data',
       paragraphs: [
         ...(appConfig.has.demos ? ['A link you share from a demo board lets others onto it under the first names you give.'] : []),
         ...(appConfig.has.capture ? [`Our browser extension, ${appConfig.name} capture, reads a page only when you press its button …`] : []),
       ],
     },
   ];
   ```

## Verify

```sh
pnpm --filter ./frontend ts
pnpm check
```

Open `/legal/privacy`: the app's paragraphs follow the template's in their section, and an added section shows in the
page and in the legal menu after the section it follows.
