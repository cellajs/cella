---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: c:credits
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, e053c321) -->

# The marketing footer links the company's name to `company.companyUrl`

`appConfig.company` takes an optional `companyUrl`, and the credits line of the marketing footer links the company's name to it in a new tab. An app sets its own address. `c:credits` now holds a `<company_anchor>` tag, so an app that renders the key itself goes through `Trans`.

## What & why

The credits line named the company without a way to reach it. `CompanyConfig` has `companyUrl`, `c:credits` wraps `{{company}}` in `<company_anchor>`, and `CompanyLink` in `marketing/footer.tsx` renders the tag as a link, or as plain text where the config names no address.

## Blast radius

An app with the template's footer compiles and shows plain text until it sets `companyUrl`. An app with a footer of its own that calls `t('c:credits')` prints the tag as text. No database or cache change.

## Run

No script: manual.

## Manual steps

1. In `shared/config/config.default.ts`, set `companyUrl` in `company` to the company's website, such as `companyUrl: 'https://www.shareworks.nl'`.
2. In a footer of the app's own, copy `CompanyLink` from the template's `frontend/src/modules/marketing/footer.tsx` and replace `t('c:credits', { year })` with `<Trans t={t} i18nKey="c:credits" values={{ year }} components={{ company_anchor: <CompanyLink /> }} />`.
3. An app that overrides `credits` in a `common.app.json` wraps `{{company}}` in `<company_anchor>` there too.

## Verify

```sh
! git grep -n "t('c:credits'" -- frontend/src
pnpm check
```

Open `/about` and scroll to the end: the company's name is underlined and opens its website in a new tab, and no `<company_anchor>` shows as text.
