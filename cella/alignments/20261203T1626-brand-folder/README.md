---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: logo-art, logo-email-dark, email-logo-dark, darkPalette, darkButton, prefers-color-scheme, write-marks
---

# The brand lives in brand/, and `pnpm cella brand` writes what derives from it

Move the app's colors, fonts, mark and name into `brand/` (`tokens.app.json`, `mark.app.svg`, `wordmark.app.svg`, `banner.app.txt`) and run `pnpm cella brand`, which needs a cella-cli release that has the command. Then delete `theme.colors`, `theme.email` and `asciiArt` from the config, `logo-art.tsx`, the app's own logo script and `logo-email-dark.png`. Mail is light-only: `theme.email` holds nine light roles.

## What & why

Each app wrote its brand in four places: `tailwind.css`, `theme.colors`, `theme.email` and its own logo script, and the copies drifted. `brand/` is the one source now. `pnpm cella brand` writes `brand.gen.css`, `shared/config/brand.gen.ts` (the config builder fills the three keys from it), `logo-art.gen.tsx`, and the favicons, icons and logo images. `Logo` spaces mark and name by `lockup.gap`. Mail drops its dark styles, `darkButton`, `darkButtonLabel` and the dark logo.

## Blast radius

Every app. Its config fails `satisfies RequiredConfig` until the three keys go. The shared package and the frontend fail to typecheck until the command has written its outputs, which an upgrade never brings. No database, cache or lens change.

## Run

No script: manual.

## Manual steps

1. Install a cella-cli release that has `pnpm cella brand`.
2. Fill `brand/` from the app's colors and drawings, in the shape of cella's files; an app that keeps cella's look keeps them as they arrive.
3. In `tokens.app.json`, set `role.logo.ink` and `inkOnDark`, the nine `role.mail` roles, `role.appIcon.ground`, `lockup.gap` and `font.sans`, `font.mono` and `font.heading`.
4. Move the app's `theme.email` colors into `role.mail`, each `theme.colors` entry into `role.themes`, and its `asciiArt` lines into `banner.app.txt`, one line per row.
5. Move a `--brand`, `--brand-foreground` or font stack that `tailwind.app.css` sets into the tokens (`role.brand`, `role.brandForeground`, `font.*`); its `@font-face` rules stay there.
6. Draw the mark and the outlined name into `mark.app.svg` and `wordmark.app.svg`, with `currentColor` for the logo's ink.
7. Run `pnpm cella brand` and commit what it writes.
8. In `shared/config/config.default.ts`, delete `asciiArt`, `theme.colors` and `theme.email`.
9. Delete `frontend/src/modules/common/logo-art.tsx` and any logo script of the app's own, such as `frontend/marks/`.
10. Import `LogoMark` and `LogoText` from `~/modules/common/logo-art.gen` in app code.
11. Delete `frontend/public/static/common/logo/logo-email-dark.png` and every image under `static/common/icons` and `static/common/logo` that nothing names.
12. In `cella/cella.config.ts`, remove the `ignored` entries for `favicon.ico`, `favicon.svg`, `static/common/icons`, `static/common/logo` and `logo-art.tsx`: they are generated output now.
13. Mail is light-only: in the app's own mail components, replace written hex with a role of `appConfig.theme.email` and delete any dark styles.

## Verify

```sh
pnpm cella brand
pnpm --filter backend test tests/emails/email-colors.test.ts
pnpm check
```

In the running app the logo's name is black in light mode and white in dark mode. A test mail to the Gmail app and to Outlook for Windows in dark mode still shows its button.
