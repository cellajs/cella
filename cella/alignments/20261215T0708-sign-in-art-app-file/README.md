---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: MorphAnimation, stamp=
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 6b91fe98) -->

# The sign-in pages draw their art from the app file `auth-art.app.tsx`

`auth-layout.tsx` renders `<AuthArt />` from the new app file `frontend/src/auth-art.app.tsx`, whose template stub renders the morph animation that the layout drew before. An app with art of its own puts it there, or returns `null` for none. `MorphAnimation` takes no `stamp`, and the `MorphStamp` type is gone.

## What & why

Apps replaced the sign-in art by pinning `auth-layout.tsx` or by keeping a stub of `common/morph-animation/` in `ignored`, and then missed the layout's other changes. The art is now an extension point of its own, and the layout stays the template's. The stub arrives with the upgrade and is the app's from then on.

## Blast radius

Every app: the stub imports `~/modules/common/morph-animation/morph-animation`, so an app without that folder, or with a stub of it that does not export `MorphAnimation` with these props, fails to compile. An app that pinned `auth-layout.tsx` for its art can unpin it. No database or cache change.

## Run

No script: manual.

## Manual steps

1. An app with sign-in art of its own moves it into `AuthArt` in `frontend/src/auth-art.app.tsx`, its imports included, and deletes the stub component it kept in `common/morph-animation/` with that stub's props interface.
2. An app that wants no art writes `export function AuthArt() { return null; }` in `auth-art.app.tsx`.
3. An app without the `common/morph-animation/` folder, or with a stub of it, fills `auth-art.app.tsx` before the type check: the arriving stub imports `MorphAnimation`.
4. An app that pinned `auth-layout.tsx` renders `<AuthArt />` where it rendered its art, and drops the pin if the art was its only reason; a pin kept for other edits stays.
5. Drop `stamp="..."` from every `MorphAnimation` and from an app stub that accepted it, such as on the features page.
6. An app that keeps `frontend/src/modules/common/morph-animation` in `ignored` of `cella/cella.config.ts` and fills `auth-art.app.tsx` with its own art may keep the entry; one that uses the template's animation removes it, so the folder updates.

## Verify

```sh
! git grep -nE "stamp=\"" -- frontend/src
pnpm check
```
