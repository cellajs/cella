<!-- review:reviewed by:flipvanhaaren (2026-12-13, fdf1ceee) -->
# Emails

Transactional email templates authored as React components and rendered to static HTML on the server. There is **no runtime dependency on [jsx-email](https://jsx.email/)**: a small subset of jsx-email v3.2.1 (MIT) is vendored under [renderer/](renderer/) and [components/primitives/](components/primitives/).

## Authoring a template

A template is created with `defineEmailTemplate()` using two functions:

- `translate(lng, statics)`: pure function returning all translated strings (must include `subject`) plus any pass-through statics.
- `component(props)`: stateless React shell built from `components/` and `components/primitives/`, with no i18n calls.

`defineEmailTemplate` types `component()` directly from what `translate()` returns (plus per-recipient placeholder strings) to prevent drift. Each definition includes type-checked `preview: { statics, recipient }` sample data; templates with distinct cases (such as sign-up vs waitlist) add keyed entries in `previewVariants`.

The template's `name` is its preview slug. Sending modules list templates in `emails` of `defineBackendModule` to enable previews. Templates in `backend/emails/templates/` are also exported from [index.ts](index.ts).

Every template renders `EmailLayout`, which frames the sender avatar, header, body panel, unsubscribe link, logo, and footer. Body children render top to bottom:

- `EmailGreeting`: the "Hi <name>," line.
- `EmailParagraph`: a paragraph of translated HTML.
- `EmailButton`: the email's primary action.
- `EmailNote`: fine print under the action (such as link expiration).
- `EmailText`: plain-text paragraph.

Layout props supply slots children cannot reach: inbox preview text, avatar, header, and the ending below request details. Headers and endings accept translated HTML like paragraphs. The layout always renders request details; templates cannot omit them.

## Escaping

`i18n` in [i18n.ts](i18n.ts) is the templates' dedicated i18next instance and HTML-escapes every interpolated value. Bodies and headers render as HTML via `SafeHtml` with unvalidated user and organization names. Place markup in the translation string (`<strong>{{entityName}}</strong>`), never in an interpolated value. Plain-text outputs (subject, preview, JSX text) spread `plainText` into options because the email header or renderer already escapes them.

HTML escaping preserves `evil.com` as plain text, which mail clients still auto-link. Because invitations place sender-chosen names in strangers' inboxes, sender, channel, and organization names in invitation and member-added emails pass through `nameInEmail`, preserving appearance while blocking auto-linking and truncating long values.

Per-recipient props render as Brevo placeholders substituted per recipient. Because Brevo HTML-escapes `{{params.x}}`, pass plain text. App-built HTML (with all user-derived fragments escaped) must be declared in `htmlParams` with a `SafeHtml` policy; the mailer sanitizes it and Brevo outputs it via `{{params.x|safe}}`.

Brevo parses subjects and bodies as templates. The mailer's `neutralizeBrevoTags` preserves its own placeholders and neutralizes all other tag openers (`{{`, `{%`, `{#`) as plain text.

## Rendering

`render()` in [renderer/render.ts](renderer/render.ts) is Node-only and async. It emits the XHTML doctype followed by the serialized element from [renderer/jsx-to-string.ts](renderer/jsx-to-string.ts). Nothing post-processes the output. Templates must emit final markup:

- Put `<style>` tags in `<head>` via `EmailLayout`'s `headChildren` (Gmail reads styles only there).
- Wrap table rows in `<tbody>`.
- Use `Conditional` and `Raw` for Outlook conditional comments and verbatim HTML.

## Colors

Emails are light-only and declare no dark styles. Components read hex roles from `appConfig.theme.email` (set in the app's `brand/`), since email clients ignore CSS variables. Avatars and heading black keep fixed colors.

Gmail apps and Outlook for Windows auto-invert colors for dark mode while preserving dark fills. Button borders keep buttons visible there. `tests/emails/email-colors.test.ts` checks text and button contrast on white and on those dark surfaces.

## Chat text

System notifications (such as new submissions or deleted-tenant records) go to the operator's [system room](../../cella/docs/deployment/RUNBOOKS.md#the-system-room) in Matrix, falling back to email if the room does not handle them. Templates opt in via `chat(lng, statics, details)` returning a `ChatText` from [chat-text.ts](chat-text.ts):

- `headlineHtml`: translated inline HTML from a `chat.*` translation key in `backend` (shown first on mobile).
- `quote`: plain user text or record lines.
- `links`: label and `href` pairs.
- `note`: trailing plain text (such as country and browser from request `details`).

The i18n instance escapes headline values just like email bodies. [chat-text.ts](chat-text.ts) escapes the quote, link labels, and note, strips headline HTML to emphasis and links, and suppresses mentions (`@room` pings nobody).

Fallback emails explain why they bypassed the room. Room-capable templates accept an optional `deliveryNote` static (`DeliveryNoteStatic`) and pass it to `EmailLayout` as `endingHtml`.

## Previewing

Previews come from templates listed in modules' `emails` arrays (keyed by `name`). Sample `preview` props are shared by previews and tests.

- **Storybook:** the _Emails / Email templates_ story fetches HTML from the dev route into an iframe with language and placeholder controls.
- **Dev route:** under `pnpm dev`, `http://localhost:4000/dev/emails` lists templates and variants, `/dev/emails/:name?lng=&variant=&placeholders=1` renders one, and `/dev/emails/:name/chat?lng=` shows formatted and plain chat text. Mounted only outside production.

`tests/emails/email-templates.test.ts` renders every preview and variant in every language and fails if a file in `emails/` is unregistered by any module.
