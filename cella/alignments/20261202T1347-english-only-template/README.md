---
breaking: true
clientCacheBump: true
caughtBy: nothing
grep: languageCodes
---

# The template ships English only

`nl` left the template's `languageCodes`, and its Dutch files in `shared/locales/nl` are gone, with the `c:nl` language
name and the unused keys `c:click`, `c:highlight`, `c:online`, `c:metrics` and `c:deploy`. An app that offers Dutch
keeps the Dutch files as its own: it restores them, ignores the folder and loads it in `backend/src/lib/i18n-locales.ts`.

## What & why

Dutch covered about a fifth of the template's keys, so a Dutch screen mixed both languages. The template now ships one
complete language, and an app adds another one whole. The five keys had no reader. `languageSchema` lost `nl`, which
narrows `languageCode` and `defaultLanguageCode` in requests, so `clientCacheVersion` rose.

## Blast radius

An app that lists `nl` in its own `languageCodes` loses its Dutch texts and the language's name at the upgrade, and
nothing fails: screens fall back to English. An app that sets its own `clientCacheVersion` raises it. No lens, no
database change.

## Run

No script: manual.

## Manual steps

1. An app that offers `nl`, on the upgrade branch: `git checkout main -- shared/locales/nl` brings the Dutch files back, then add `shared/locales/nl` to `ignored` in `cella/cella.config.ts`.
2. Put the `nl` imports and the `nl:` entry back in `backend/src/lib/i18n-locales.ts`, under a `// fork: Dutch` marker.
3. Add `"nl": "Nederlands"` to `shared/locales/en/common.app.json`: the language menu shows it.
4. Raise `clientCacheVersion` in the app's `shared/config/config.default.ts` by one.
5. Give an app's own use of `c:click`, `c:highlight`, `c:online`, `c:metrics` or `c:deploy` a key in `common.app.json`.

## Verify

```sh
pnpm check
```

With `nl` offered, the language menu lists Nederlands, and an account set to Dutch reads Dutch texts in the app and its emails.
