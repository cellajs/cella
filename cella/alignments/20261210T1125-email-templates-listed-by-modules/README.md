---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: preview-fixtures, emailPreviews, makeEmailStory
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, edd1f458) -->

# An email template has a name, and the module that sends it lists it

Each `defineEmailTemplate` call takes `name`, the preview's slug, and the module that sends the template lists it in
`emails` of `defineBackendModule`. `backend/emails/preview-fixtures.ts` imports no template, and the email stories are one
story that picks from the dev route's list. `backend/emails/types.ts` no longer exports `FrameProps`, `RecipientProps`,
`HtmlParams`, `EmailPreviewData`, `RequestDetailsDeclaration` or `ChatRendering`, and exports `AnyEmailTemplateDef`.

## What & why

`preview-fixtures.ts` imported every template into one map, and `email-templates.stories.tsx` held a line per preview,
so an app's own email edited two template files that change often. `getEmailTemplates()` in `backend/src/lib/module.ts`
now holds what modules declare, which the preview route, `renderEmailPreview` and the email tests read. `types.ts`
writes the template type once: `defineEmailTemplate` restates only `translate` and `component`.

## Blast radius

An app with email templates of its own, an edit to `preview-fixtures.ts` or the email stories, or an import of a type
named above. No database, lens, spec or cache change. An app without templates of its own is unaffected.

## Run

No script: manual.

## Manual steps

1. Give each of the app's `defineEmailTemplate` calls `name: '<slug>'`, the slug its `preview-fixtures.ts` entry had.
2. List each template in `emails` of the `defineBackendModule` call of the module that sends it, and keep its file in that module's `emails/` folder: the email tests fail for a template there that no module lists.
3. Drop the app's entries from `preview-fixtures.ts` and its `makeEmailStory` lines.
4. Replace `FrameProps` with `{ frame: EmailFrame }` and `RecipientProps<R>` with the recipient's fields typed as strings.

## Verify

```sh
pnpm check
pnpm --filter backend test tests/emails
```
