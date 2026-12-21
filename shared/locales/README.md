<!-- review:reviewed by:flipvanhaaren (2026-12-12, c5187f1f) -->
# Locales

[i18next](https://www.i18next.com/), [react-i18next](https://react.i18next.com/), [i18n Ally](https://github.com/lokalise/i18n-ally/wiki).

### Files and namespaces

Each file in `<lng>/` is its own namespace (`about.json` is `about:`), except files merged by `namespaces.json`: `common.json` + `common.app.json` form `c`, and `error.json` + `error.app.json` form `error`, with `.app.json` overriding template keys. No `common:` or `common.app:` namespace exists; `t('common.app:key')` resolves to nothing.

App `.app.json` files hold app-specific text and template overrides (shipped empty in the template). Backend text that apps may override (such as notification or digest lines) lives in `common.json`, since `backend.json` has no app file.

Pages with many dedicated strings get their own file. Register added languages or files in `backend/src/lib/i18n-locales.ts`.

### Key conventions

Translation keys identify concepts rather than wording. Text can change without renaming the key. Keep copy short and use sentence case.

**One key, one sentence.** Each translation key holds a complete sentence or label. Slots accept a name, number, date, or bare noun, never a clause or verb. Never assemble sentences from multiple keys or append words to a translation.

Never put an article or demonstrative before a noun slot (`this {{resource}}`): languages like Dutch vary gender by noun (`deze organisatie`, `dit project`), and the template cannot know an app's entity genders. Refer to the entity directly or use "it".

| Family | Key | Text |
| --- | --- | --- |
| Title and explanation | `<key>`, `<key>.text` | `.text` explains the title; standalone sentences outside a prefix group also end in `.text` |
| Action on a noun | `<verb>_resource` | `Create {{resource, lowercase}}` |
| Outcome toast | `success.<verb>_resource` | `{{resource}} has been created.` |
| Failure toast | `error:<verb>_resource` | `{{resource}} could not be created` |
| Confirmation | `confirm.<verb>_resource` | `Delete {{resource, lowercase}} <strong>{{name}}</strong>?`, followed by consequences |
| Empty state | `no_resource_yet`, `no_resource_found` | `No {{resource, lowercase}} yet` |
| Placeholder | `placeholder.<what>` | `Search {{resource, lowercase}}...` |
| Noun | `<noun>`, `<noun>_other` | `Member`, `Members`; card or page titles may use a dedicated key |
| Count | `<noun>_count_one`, `<noun>_count_other`, or `resource_count` | `{{count, number}} members` |
| One named or many counted | `<key>`, `<key>_counted` | caller picks by count |

- Wrap specific entity or item names in `<strong>` (`Revoke API key <strong>{{name}}</strong>?`), never quotes, and render through `NamedText`.
- A sheet or dialog opened over an entity page includes that entity's name (`Manage users invited to join <strong>{{name}}</strong>.`), since the page header is hidden behind it. Generic tab or card descriptions stay generic.
- Pass nouns in label form (`t('c:organization')`). Inline sentences format them with `{{resource, lowercase}}` (lowercasing the first letter while preserving acronyms like "API key"); languages that capitalize nouns omit the formatter. Lowercase an entire translation at the call site when needed.
- `{{appName}}` and `{{company}}` are injected into every translation automatically.
- One specific item and a counted plural use separate keys (`<key>` and `<key>_counted`), not plural suffixes: `_one` covers 21 in Russian and 0 in French, and `_many` is itself a plural suffix.
- Omit `_one` and `_other` when both texts match; i18next falls back to the base key, and languages needing distinct forms add them.

### Checks and renames

`pnpm cella i18n` reports, per namespace and language:

- missing translation keys
- keys missing from English
- translations identical to English
- interpolation or tag mismatches with English
- missing or unused plural forms for a language
- template keys overridden by `.app.json`

`pnpm cella i18n unused` lists unreferenced translation keys. `pnpm cella i18n rename c:old_key c:new_key` renames a key across all locales and code.

### Editor support

`t('c:accept')` types as its English literal (`"Accept"`) for hover previews in editors. Keys added since the last `pnpm ts` or Vite start type as `string` until refreshed.

i18n Ally (`lokalise.i18n-ally`) reads `.vscode/.locales-cache`, written by the dev server because raw files do not map to the merged `c` namespace. Run `pnpm dev` once if annotations are missing. Put its settings in the gitignored `.vscode/settings.json`:

```json
{
  "i18n-ally.localesPaths": [".vscode/.locales-cache"],
  "i18n-ally.annotationDelimiter": ".",
  "i18n-ally.keystyle": "flat",
  "i18n-ally.dirStructure": "dir",
  "i18n-ally.displayLanguage": "en",
  "i18n-ally.extract.keygenStrategy": "slug",
  "i18n-ally.extract.keygenStyle": "snake_case",
  "i18n-ally.enabledFrameworks": ["react-i18next"],
  "i18n-ally.extract.autoDetect": true,
  "i18n-ally.namespace": true,
  "i18n-ally.pathMatcher": "{locale}/{namespace}.json"
}
```
