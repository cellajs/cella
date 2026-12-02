---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: max-w-form, container-form, w-3/10, w-7/10, max-w-236
---

# A page is a page width, an aside and a content width

An app's own two-column pages move to `AsideLayout` (`modules/common/page/aside-layout.tsx`): an aside of
`--container-aside` beside content that takes the rest. `max-w-form` and `--container-form` are gone: `container`
stops at `--container-page`, and a page without an aside centers its content at `max-w-content`.

## What & why

Three widths in `tailwind.css` size a page: `--container-page` (87.5rem, the `container` cap, which moves out of
`tailwind-plugin.ts`), `--container-aside` (20rem) and `--container-content`, the rest at full width (64.5rem).
`AsideLayout` replaces the 3/10 and 7/10 split the settings pages wrote by hand. A width a page computed by hand, such
as a 59rem feed, becomes `max-w-content`, and pages with and without an aside line up.

## Blast radius

Apps with their own aside layouts, `max-w-form` or hand-computed column widths. An unknown class fails without an
error. Asides show from `lg` (was `md`), and content beside an aside is 64.5rem at full width (was about 59rem). No
cache bump, migration or lens.

## Run

No script: manual.

## Manual steps

1. Replace each split of `md:w-3/10 md:min-w-48` beside `md:w-7/10` with `<AsideLayout aside={…}>` and the content as its one child element. A sticky aside goes in `aside` itself: its column stretches to the content's height.
2. Replace a centered column sized by hand to match the content beside an aside (`max-w-236` in a feed) with `<AsideLayout>` without an aside inside the page's `container`.
3. Drop `max-w-form` inside a `container`, use `max-w-page` elsewhere, and rename a `--container-form` override in `app.css` to `--container-page`. An app that changed `frontend/src/utils/cn.ts` lists `page`, `aside` and `content` in its `theme.container`.
4. Move a stand-in for the aside on small screens from `md:hidden` to `lg:hidden`.
5. Record [20261129T2241-form-width](../20261129T2241-form-width/README.md) as handled by this one when it is still open: `max-w-form` is gone.

## Verify

Run the grep terms over the app's own files; none should remain. Once the page column reaches its full width, the
account page and a channel's settings show a 20rem aside beside 64.5rem of content, and the home page's column is as
wide as that content.

```sh
pnpm check
```
