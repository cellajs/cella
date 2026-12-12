<!-- review:flipvanhaaren status:reviewed (2026-12-12, c5187f1f) -->
# Locales

[i18next](https://www.i18next.com/), [react-i18next](https://react.i18next.com/), [i18n Ally](https://github.com/lokalise/i18n-ally/wiki).

### Files and namespaces

Each file in `<lng>/` is a namespace of its own (`about.json` is `about:`), except the files `namespaces.json` merges: `common.json` and `common.app.json` are the `c` namespace, `error.json` and `error.app.json` the `error` namespace, and the `.app.json` file's keys win. No `common:` or `common.app:` namespace exists; `t('common.app:key')` resolves to nothing.

An app's `.app.json` files hold its own texts and its wording of template keys; the template ships them empty. A backend text an app words its own (a notification or digest line) lives in `common.json`, since `backend.json` has no app file.

A page with many texts of its own gets a file of its own. A language or file an app adds registers in `backend/src/lib/i18n-locales.ts`.

### Key conventions

A key names the concept, so its text can change without a rename. Texts are short and only the first letter of the first word is uppercase.

**One key, one sentence.** A key holds a whole sentence or label. A slot takes a name, a number, a date or a bare noun, never a clause or a verb. Code never builds a sentence from several keys or appends words to a translation.

No article or demonstrative stands before a noun slot (`this {{resource}}`): Dutch writes `deze organisatie` but `dit project`, and the template cannot know the gender of an app's entity names. The sentence names the thing or says "it".

| Family | Key | Text |
| --- | --- | --- |
| Title and explanation | `<key>`, `<key>.text` | `.text` explains the title; any other sentence outside a prefix group ends in `.text` too |
| Action on a noun | `<verb>_resource` | `Create {{resource, lowercase}}` |
| Outcome toast | `success.<verb>_resource` | `{{resource}} has been created.` |
| Failure toast | `error:<verb>_resource` | `{{resource}} could not be created` |
| Confirmation | `confirm.<verb>_resource` | `Delete {{resource, lowercase}} <strong>{{name}}</strong>?`, then what follows from it |
| Empty state | `no_resource_yet`, `no_resource_found` | `No {{resource, lowercase}} yet` |
| Placeholder | `placeholder.<what>` | `Search {{resource, lowercase}}...` |
| Noun | `<noun>`, `<noun>_other` | `Member`, `Members`; a card or page title may keep a key of its own |
| Count | `<noun>_count_one`, `<noun>_count_other`, or `resource_count` | `{{count, number}} members` |
| One named or many counted | `<key>`, `<key>_counted` | the caller picks by count |

- A sentence that names something wraps the name in `<strong>` (`Revoke API key <strong>{{name}}</strong>?`), never in quotes, and renders through `NamedText`.
- A sheet or dialog opened over an entity page names that entity (`Manage users invited to join <strong>{{name}}</strong>.`): the page header is out of view behind it. Texts that describe a kind of tab or card stay generic.
- A caller passes a noun in its label form, `t('c:organization')`. A translation that puts it inside a sentence writes `{{resource, lowercase}}`, which lowercases the first letter and keeps an acronym ("API key"); a language that capitalizes nouns leaves the formatter out. A whole translation shown lowercase inside a line, such as a note after a name, is lowercased at the usage site.
- `{{appName}}` and `{{company}}` are filled in for every translation; a caller passes neither.
- One named item and a counted many are two keys, not plural forms: `_one` also covers 21 in Russian and 0 in French, and `_many` is itself a plural suffix.
- `_one` and `_other` with the same text are one base key: i18next falls back to it, and a language that needs separate forms adds them.

### Checks and renames

`pnpm cella i18n` reports, per namespace and language:

- the keys a translation misses
- the keys English lacks
- translations equal to English
- interpolations and tags that differ from English
- plural forms a language lacks or never uses
- the template keys an app's `.app.json` file overrides

`pnpm cella i18n unused` lists the keys no code names. `pnpm cella i18n rename c:old_key c:new_key` renames a key in every language and in the code.

### Editor support

`t('c:accept')` types as its English text, `"Accept"`, so an editor shows the text on hover. A key added since the last `pnpm ts` or Vite start types as `string` until the next one.

i18n Ally (`lokalise.i18n-ally`) reads `.vscode/.locales-cache`, the merged files the dev server writes: no raw file maps to the merged `c` namespace. Run `pnpm dev` once if annotations are missing. Its settings go in the gitignored `.vscode/settings.json`:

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
