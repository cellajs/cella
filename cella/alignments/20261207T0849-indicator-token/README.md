---
breaking: false
clientCacheBump: false
grep: bg-brand
---

# The marks of the current item take `--indicator`

The page tabs' line, the sheet tabs' line, the menu sheet's current line and the scroll spy's bar draw `bg-indicator`,
a new token that is each mode's primary. An app that wants them in another color sets `--indicator` in its
`tailwind.app.css`, and an app whose own code marks a current item with `bg-brand` moves it to `bg-indicator`.

## What & why

`--brand` colored two kinds of marks: where a person is and what waits for them. In an app whose charts or data take
the brand's color, a tab's line read as one more data mark. `--brand` keeps the `brand` button and badge, the count
badges and the status dots; `--color-indicator` in `tailwind.css` is new.

## Blast radius

Visual only. In an app whose `brand/` sets a brand color, or whose users pick a theme color, the current-item lines
turn to primary. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. To keep the brand color on these marks, add `:root, .dark { --indicator: var(--brand); }` to `frontend/src/styling/tailwind.app.css`.
2. Move each `bg-brand` in the app's own code that marks a current item (a selected tab, an open row) to `bg-indicator`; one that marks what waits stays.

## Verify

```sh
pnpm check
```

Open a page with tabs in light and dark mode: the active tab's line has the color of `--indicator`.
