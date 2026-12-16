---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: supportText, support_email
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 499cc8cf) -->

# An email's body is the children of `EmailLayout`

`EmailMessage` is gone: a template writes its body as children of `EmailLayout` with `EmailGreeting`, `EmailParagraph`,
`EmailButton` and `EmailNote` from `backend/emails/components`. The support text comes from the frame, so `EmailLayout`
takes no `supportText` and a template's `translate` returns none. `greetingStyle`, `noteStyle` and `avatarRowStyle` left `styles.ts`.

## What & why

`EmailMessage` took the body as props (`greeting`, `bodyHtml`, `action`, `note`) beside the layout's, and every template
translated the same support text. Children show the email in the order it reads, and a template with one extra block
(the step-up code) uses the same pieces. `emailFrame` translates `backend:email.support_email` once into
`EmailFrame.supportText`, which the footer reads.

## Blast radius

An app's own email templates, and a test that builds an `EmailFrame` by hand. The HTML every template renders is
unchanged. No database, lens, spec or cache change. An app without email templates of its own is unaffected.

## Run

No script: manual.

## Manual steps

1. Replace `<EmailMessage ...>` with `<EmailLayout frame previewText avatarName headerHtml endingHtml>` around `{hiText && <EmailGreeting>{hiText}</EmailGreeting>}`, `<EmailParagraph html={bodyHtml} />`, `<EmailButton href={action.href}>{action.label}</EmailButton>` and `<EmailNote>{note}</EmailNote>`, each only where the template passed it.
2. Drop `supportText` from each `translate` return, component's props and `EmailLayout` call.
3. Replace `<EmailText style={greetingStyle}>` with `<EmailGreeting>` and `<EmailText><SafeHtml html={x} policy="inline" /></EmailText>` with `<EmailParagraph html={x} />`.
4. A test frame such as `{ lang: 'en' }` adds `supportText`.

## Verify

```sh
pnpm check
pnpm --filter backend test tests/emails
```
