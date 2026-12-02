---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: app-utilities.css, plus-grain, plus-dither, resting-text, foreground-rest, glow-underline, glow-stops, page-enter-curtain
roots: frontend
---

# One app stylesheet, `tailwind.app.css`, imports the template's

`frontend/src/styling/app.css` and `app-utilities.css` merge into `frontend/src/styling/tailwind.app.css`, which
`main.tsx` and Storybook load and whose first line imports `tailwind.css`. The codemod writes that file from the app's
two, drops their `ignored` entries, re-points the app's own imports of `styling/tailwind.css`, adds the `plus-grain.css`
import to a script that paints the grain, and appends `resting-text` to the app stylesheet when the app still uses it.

## What & why

`app.css` loaded in the `app` layer, ahead of the template's `@theme`: an app's theme key lost to the template's, its
rules lost to every unlayered template rule, and `@utility` needed a second file. `tailwind.app.css` comes after
`tailwind.css`. `tailwind.css` imports no `gradients.app.css` or `plus-grain.css`; `focus-ring`, `no-focus-ring` and
`more-contrast` are CSS variants; `resting-text`, `--foreground-rest`, `glow-underline`, `--glow-stops`, `.plus-dither`
and `.page-enter-curtain` left it.

## Blast radius

Every app: `main.tsx` imports the new file. Rules from `app.css` leave the `app` layer: they still outrank utilities, and
meet unlayered template CSS on specificity. It needs the CLI version the template's `package.json` names. No lens,
database or `clientCacheVersion` change.

## Run

```sh
pnpm cella align run 20261202T1023-app-stylesheet                       # report only
pnpm cella align run 20261202T1023-app-stylesheet -- rewrite frontend   # apply
```

## Manual steps

1. The upgrade stops at the config gate over the two `ignored` entries the template dropped: rerun it with `--keep-config`. The codemod drops them.
2. A conflict in `tailwind.css` over its import lines, where an app removed the gradients or grain import: take the template's side.
3. Run the codemod with `rewrite`, then read `tailwind.app.css`: delete a comment about the layer, the two files or the order of `@theme`, and an `@layer base` wrapper around the app's tokens, which now only lowers their rank.
4. A `@theme` key the app set in `app.css` now also replaces a key the template sets: check `--font-*`, `--container-*` and `--animate-*` keys the app declares.
5. An app without the grain deletes `frontend/src/styling/plus-grain.css` and keeps its `ignored` entry; a script the codemod reports "by hand" paints the grain with no file to import.
6. `glow-underline` and `--glow-stops` moved to `frontend/src/modules/marketing/glow.css`, and `.plus-dither` and `.page-enter-curtain` are gone: an app file that names one copies the rule into a stylesheet of its own.
7. A token of the app's own that raises under increased contrast declares it once, under `@variant more-contrast` in a `:root, .dark` rule.
8. An app `@custom-variant` now sorts after the template's: on an element that carries a class under each for the same property, the app's variant wins.

## Verify

```sh
pnpm cella align run 20261202T1023-app-stylesheet   # 0 stylesheets to merge, 0 config entries to drop, 0 imports to re-point
pnpm check
pnpm --filter frontend build                        # the Tailwind compile, which pnpm check does not run
```
