---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: ChartContainer, ChartTooltipContent
---

# `ChartContainer` sets no aspect ratio

`ChartContainer` no longer carries `aspect-video`: a chart of the app's own that named no height and no ratio gives
itself one. `ChartTooltipContent` takes the popover's look and prints a value of 0.

## What & why

The container's `aspect-video` worked against every chart that set a height, which had to pass `aspect-auto` to cancel
it. The tooltip drew a frame of its own (`border-border/50`, `rounded-lg`, `shadow-xl`) beside the app's popovers, and
`item.value &&` left out a count of 0. The tooltip now reads `bg-popover`, `rounded-md`, `border` and `shadow-md`.

## Blast radius

Frontend only, visual. A chart without a height or a ratio class takes its content's height. A chart that passes
`aspect-auto` keeps working. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Give each `ChartContainer` of the app's own that sets no height and no ratio `aspect-video` or a height.
2. Drop `aspect-auto` where a chart passed it to cancel the ratio.

## Verify

```sh
pnpm check
```

Open each chart of the app's own: it stands as high as before. Hover a point whose value is 0: the tooltip prints 0.
