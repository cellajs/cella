---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: AvatarGroup, -space-x-, space-y-, divide-x, divide-y
---

# An avatar group overlaps with *:not-first:-ms-2, and the style check reports space-* and divide-* widths

`AvatarGroup` in `frontend/src/modules/ui/avatar.tsx` overlaps its children with `*:not-first:-ms-2` where it had `-space-x-2`. An app that passes its own overlap as `className="-space-x-4"` writes `*:not-first:-ms-4`. With `@cellajs/cli` 0.12.1, `pnpm check` reports every `space-x-*`, `space-y-*` and `divide-*` width, `animate-in` and `animate-out`, and a `cubic-bezier(` outside `tailwind.css`.

## What & why

The style rules `child-spacing` and `motion-timing` arrive with `@cellajs/cli` 0.12.1. The template's last two sites follow: the pricing list takes `flex flex-col gap-2`, and the avatar group's negative overlap, which `gap` cannot express, becomes a margin on each child but the first. A `-space-x-*` in `className` no longer replaces the group's own overlap: both would apply.

## Blast radius

Apps that pass a `-space-x-*` to `AvatarGroup`, and every app with a site the two rules report. Children of an avatar group stay as they are. No database, API or client cache change.

## Run

No script: manual.

## Manual steps

1. On an `AvatarGroup`, replace `-space-x-<n>` in `className` with `*:not-first:-ms-<n>`.
2. Run `pnpm check` and rewrite each `child-spacing` site with `gap-*` on a flex or grid container, or a border on the child.
3. Rewrite each `motion-timing` site with a transition on the state's attribute, or an easing of `frontend/src/styling/tailwind.css`.

## Verify

```sh
pnpm check
```

Look at one avatar group that set its own overlap: the avatars overlap as far as before.
