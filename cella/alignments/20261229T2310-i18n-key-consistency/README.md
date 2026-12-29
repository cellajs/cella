---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# Consistent locale keys, promoted generic words and dynamic templates

App-specific code and `.app.json` locale overrides that reference renamed, promoted, deduplicated or removed template keys need updating, and any `Trans` import should use `KeyedTrans`.

## What & why

Template keys in `shared/locales/en/common.json`, `error.json` and `backend.json` were cleaned up for consistency and reuse: generic short labels moved out of narrow prefixes (`docs.*`, `retention.*`, `export.*`, `annotation.*`, `file_kind_*`, `notifications.*`, `offline_files.*`, `render_mode.*`, `share.*`, `lti_tool*`, `backend:email.*`) to top-level `c:` keys; static verb-noun pairs moved to dynamic `*_resource` / `resource_*` templates (`search_resource`, `select_resource`, `copy_resource`, `open_resource`, `go_to_resource`, `back_to_resource`, `resource_count`, etc.); `invite_*`, `annotation_*` and `step_up_*` use dot prefixes; duplicates and unused keys were removed.

## Blast radius

Breaking only for app-owned files or `.app.json` overrides referencing the renamed, promoted or removed keys (such as `invite_state_already_role_*` → `invite.state_already_role_*` or `placeholder.search_resource` → `search_resource`). No database changes and no `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. Run `pnpm locales:types && pnpm ts` and update any old `c:`, `error:` or `backend:` keys to their promoted top-level names or dynamic `*_resource` templates.
2. Update any `.app.json` overrides (such as `invite_state_already_role_*` → `invite.state_already_role_*`), and remove any app-owned duplicates of newly promoted template keys (`c:table`, `c:label`, `c:request`, `c:period`, `c:error_other`, `c:search_resource`).
3. Run `pnpm cella i18n` to catch orphaned keys in other languages, and replace direct `Trans` imports from `react-i18next` with `KeyedTrans`.

## Verify

```sh
pnpm cella i18n
pnpm check
```
