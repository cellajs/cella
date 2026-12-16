---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: <ScrollArea, autoResize, horizontalScroll, TextareaProps, use-auto-resize, <Toggle, SidebarMenuButton
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 846e4343) -->

# The content of a scroll area grows, and `autoResize` and `horizontalScroll` go

A `ScrollArea` whose child scrolls by itself needs `viewportClassName="grid-rows-[100%]"`: nothing catches a missing one. The type check names the uses of `autoResize`, `horizontalScroll`, `TextareaProps` and a number as the `value` of `Toggle`. No codemod.

## What & why

The content of `ScrollArea` had the height of its frame, so a sticky header left with the first screen of a long sheet. It now grows with its children and still fills a taller frame. `Textarea` grows through `field-sizing` alone, which needs no prop. `horizontalScroll` had no effect. `Toggle` takes Base UI's props, and the sidebar draws the shared `focus-effect` ring.

## Blast radius

An app with a `ScrollArea` of its own around a column that scrolls by itself, or one that passes the props above. An app that only has the template's copies is unaffected. No database, wire or cache change.

## Run

No script: manual.

## Manual steps

1. Give a `ScrollArea` with a child that scrolls by itself (`h-full overflow-y-auto`, as a board's columns) `grid-rows-[100%]` in `viewportClassName`, as `board-layout.tsx` does.
2. Drop classes that made the content grow before, such as `[&>div]:h-auto!` and `[&>div]:min-h-full!` in `viewportClassName`.
3. Drop `autoResize` from `Textarea` and `InputGroupTextarea`; add `resize-none` where the drag handle should stay hidden. `TextareaProps` is `ComponentProps<'textarea'>`.
4. Drop `horizontalScroll` from `ScrollArea`.
5. Pass `Toggle` a string as `value`.
6. On a `SidebarMenuButton` whose container clips its ring, write `focus-inset` for `ring-inset`.

## Verify

Open a page for each `ScrollArea` of the app's own: a column inside scrolls by itself, and a sticky header holds to the end of a long list.

```sh
pnpm check
```
