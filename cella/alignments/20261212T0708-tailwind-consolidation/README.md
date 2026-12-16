---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: faint-foreground, text-2xs, link-decoration-strong, stuck-edge, page-enter, strip-fade, edgeless, resting-avatar, avatar-rest, soft-gradient, soft-bg-strong, soft-bg-stronger, soft-text-strong, soft-text-stronger, soft-border-medium, bg-indicator, panel-edge, background-hover, muted-hover, edge-overlay, glass-edge-hover, animate-skeleton, animate-dot-landed, animate-accordion, animate-collapsible, focus-inner, focus-gap, choice-set, sidebar-accent, sidebar-foreground, text-editing:
roots: frontend/src
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c263c273) -->

# tailwind.css drops the classes and tokens another one covers

`frontend/src/styling/tailwind.css` lost about 300 lines: a utility with one caller is written out there, a token that held another token's value is that token, and the text steps are three. A class or custom property that went compiles to nothing, without an error. The codemod renames every use that has one successor in app code and lists the rest for the manual steps.

## What & why

The file had doubled in six months. What went:

- `faint-foreground`, the sidebar's tokens, `indicator`, `panel-edge`, `text-2xs` and the opaque hover fills: `muted-foreground`, `muted`, `primary`, `border`, `text-xs` and `hover` replace them.
- The four intent foregrounds: one `intent-foreground`.
- `stuck-edge`, `page-enter`, `strip-fade`, `edgeless` and the soft button's strong steps: plain classes at the caller.
- Accordion, collapsible, skeleton and landed-dot keyframes: a height transition, `pulse` and `ping`.

## Blast radius

Every app file that names one of the `grep` terms, up to 40 per app, and an app stylesheet that sets a token that went. Looks only: no API, no database, no `clientCacheVersion` bump. An app that uses none of them is unaffected.

## Run

```sh
pnpm cella align run 20261212T0708-tailwind-consolidation                           # report only
pnpm cella align run 20261212T0708-tailwind-consolidation -- rewrite frontend/src   # apply
```

## Manual steps

1. `resting-avatar`, `--avatar-rest` and `--avatar-rest-foreground`: use `grayscale` under the same variant, or copy their blocks from this folder's [app-utilities.css](./app-utilities.css) into `frontend/src/styling/tailwind.app.css`.
2. `soft-gradient`: copy its block from [app-utilities.css](./app-utilities.css) into `tailwind.app.css`.
3. `stuck-edge`, `page-enter`, `strip-fade` or `edgeless` behind a variant: write out the classes the codemod gives the plain form, each under that variant.
4. `animate-dot-landed` becomes `animate-[ping_1.2s_ease-out_2_forwards] opacity-45 motion-reduce:hidden`, in place of `opacity-0`.
5. `animate-accordion-*` and `animate-collapsible-*`: take the height transition classes of `modules/ui/accordion.tsx` and `modules/ui/collapsible.tsx`.
6. `focus-inner`, `focus-gap` and `choice-set` are rules of `modules/auth/auth-layout.css` now: a page outside the auth layout that used one copies the rule into a stylesheet of its own.
7. A color with an opacity that the codemod left, such as `bg-muted-hover/50`: pick the fill and one opacity.
8. `var(--background-hover)` and `var(--muted-hover)` in a stylesheet become `color-mix(in srgb, var(--background), var(--foreground) 5%)`, with `--muted` for the second.
9. A stylesheet that sets `--faint-foreground`, `--link-decoration-strong`, `--sidebar*` or `--edge-overlay` on a scope: delete the line, nothing reads it.
10. A stylesheet that sets `--secondary`, `--accent`, `--popover` or `--indicator` to a color of its own also declares the color in `tailwind.app.css`: `@theme inline { --color-accent: var(--accent); }`.
11. `--chart-1` to `--chart-5`: a chart names its own series colors.
12. `SidebarMenuButton` takes no `variant`: its `outline` form had no caller.

## Verify

```sh
pnpm cella align run 20261212T0708-tailwind-consolidation   # "Would rewrite 0 file(s); 0 file(s) need a manual step."
pnpm check
```

Open a page of the app's own that used one of the classes, in light and dark: its text, hover fill and sticky header line show as before, a step apart at most.
