# Emails

Transactional email templates, authored as React components and rendered to static HTML on the server. There is **no runtime dependency on [jsx-email](https://jsx.email/)**: a small subset of jsx-email v3.2.1 (MIT) is vendored under [renderer/](renderer/) and [components/primitives/](components/primitives/).

## Authoring a template

A template is a `defineEmailTemplate()` definition with two parts:

- `translate(lng, statics)`: pure function returning every translated string (plus any pass-through statics the component needs). Must include `subject`.
- `component(props)`: a dumb React shell built from `components/` and `components/primitives/`. No i18n calls.

`defineEmailTemplate` types `component()` to exactly what `translate()` returns (plus per-recipient placeholder strings), so the two cannot drift. Each definition carries a `preview: { statics, recipient }` field with sample data, type-checked against its own props, and a template whose email reads differently per case (a sign-up, a waitlist) adds each case under a name in `previewVariants`. Export the template from [index.ts](index.ts), register its preview slug in [preview-fixtures.ts](preview-fixtures.ts) and add a story for it and for each variant in `frontend/src/stories/email-templates.stories.tsx`.

Two components carry the shared markup:

- `EmailMessage` is the whole email for a standard message: greeting, one translated HTML paragraph, an action button and a fine-print note, each optional except the paragraph. Most templates are only this.
- `EmailLayout` is the frame around every email: sender avatar, header, body panel, unsubscribe link, logo and footer. A template whose body is more than one paragraph (welcome, newsletter, digest) passes its own children to it.

Headers are translated HTML, like bodies. Add a prop to either component only when a template needs it.

## Escaping

`i18n` in [i18n.ts](i18n.ts) is the templates' own i18next instance, and it HTML-escapes every interpolated value: bodies and headers render as HTML through `SafeHtml`, and user and organization names reach them unvalidated. Markup belongs in the translation string (`<strong>{{entityName}}</strong>`), never in a value. A plain-text output that interpolates values (the subject, the preview, JSX text) spreads `plainText` into its options, because the email header or the renderer escapes it once already.

Per-recipient props leave the render as Brevo placeholders, and Brevo fills them per recipient: `{{params.x}}` comes out HTML-escaped, so pass these values as plain text. A value that is HTML the app built itself, with every user-derived fragment escaped, is declared in the template's `htmlParams` with its `SafeHtml` policy. The mailer sanitizes it by that policy and Brevo prints it through `{{params.x|safe}}`.

Brevo reads the subject and body as templates. The mailer's `neutralizeBrevoTags` keeps only its own placeholders and writes every other tag opener (`{{`, `{%`, `{#`) as plain text.

## Rendering

`render()` in [renderer/render.ts](renderer/render.ts) writes a React element as the HTML that is sent: the XHTML doctype, then the element as [renderer/jsx-to-string.ts](renderer/jsx-to-string.ts) serializes it. Node-only and async. Nothing re-parses the result, so a template writes final markup:

- a `<style>` goes in the head, through `EmailLayout`'s `headChildren`: Gmail reads styles only there;
- a table's rows sit in a `<tbody>`;
- `Conditional` and `Raw` write Outlook's conditional comments and verbatim HTML where they stand.

## Colors

Email is light-only: it declares no dark styles. Its colors are the roles of `appConfig.theme.email`, which the app's `brand/` sets in hex, because email clients read no CSS variables. A component reads a role where one fits. The avatars, the heading's black and the newsletter's code and notices keep colors of their own.

Gmail's apps and Outlook for Windows recolor an email for dark mode on their own and leave a dark fill alone. The button's edge keeps it visible there. `tests/emails/email-colors.test.ts` checks the text and the button on white and on the dark panels those clients use.

## Chat text

A system message, such as a new request or the record of a removed tenant, goes to the operator's [system room](../../cella/docs/deployment/RUNBOOKS.md#the-system-room) in Matrix, and to email where the room does not take it. Its template opts in with `chat(lng, statics, details)` beside `translate` and `component`. It returns a `ChatText` from [chat-text.ts](chat-text.ts):

- `headlineHtml`: translated inline HTML from a key under `chat.*` in the `backend` namespace. The first line, which a phone shows.
- `quote`: plain text a person typed, or a record's lines.
- `links`: a label and an href each.
- `note`: plain text after the links, such as the country and browser the request `details` hold.

The i18n instance escapes the headline's values, as it does in an email body. The renderer in chat-text.ts escapes the quote, the link labels and the note, and keeps only emphasis and links in the headline. It marks the message as mentioning no one: a typed `@room` pings nobody.

The email that replaces a room message says why. A template the room can take accepts the optional `deliveryNote` static (`DeliveryNoteStatic`) and passes it to the layout as `endingHtml`.

## Previewing

`preview-fixtures.ts` maps each preview slug (used in URLs and Storybook story names) to its template; the sample props live on the template's `preview` field and are shared by previews and tests.

- **Storybook**: the _Emails / Email templates_ stories fetch rendered HTML from the backend into an iframe, with language and placeholder controls.
- **Dev route**: with the backend running (`pnpm dev`), `http://localhost:4000/dev/emails` lists templates and their variants, and `/dev/emails/:name?lng=&variant=&placeholders=1` renders one. Mounted only outside production. For each template with a chat text, the list links `/dev/emails/:name/chat?lng=`, which shows the formatted message and its plain text.

`tests/emails/email-templates.test.ts` renders every fixture and variant in every language.
