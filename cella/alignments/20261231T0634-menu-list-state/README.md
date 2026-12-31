---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: useMenu, errorPlaceholderFallback, MenuSheetSection, LazyBlockNoteFullHtml.preload
---
<!-- review:unreviewed -->

# The menu tells which of its lists failed, and a failed part retries through `ReadBoundary`

`useMenu` returns `{ menu, listStateOf }`: `listStateOf(['project'])` gives that list's `isLoading`, `error` and `retry`, in place of one `isLoading` and `error` for the whole menu. `errorPlaceholderFallback` is gone: `<ReadBoundary>` from `~/modules/common/read-state` is the error boundary, with a retry.

## What & why

`useMenu` set `error` only while the whole menu was empty. A menu with organizations and a failed project list read as "no projects", and pages built on it said so. Each list has its own state now, and the menu shows a failed one in its section, a nested type with its parents. `useChannelListQueries` takes `meta` and `placeholderData` as a fourth argument, and a failed code load reads as a network error everywhere.

## Blast radius

App code that reads `isLoading` or `error` from `useMenu`, renders `MenuSheetSection` or uses `errorPlaceholderFallback` stops compiling. An app that reads only `menu` compiles, but may still take a failed list for an empty one. No database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `const { menu, isLoading, error } = useMenu(id)` becomes `const { menu, listStateOf } = useMenu(id)` with `const { isLoading, error, retry } = listStateOf([...])` for the types the view reads.
2. A view that says "none" from an empty `menu.<type>` first checks that `listStateOf(['<type>'])` neither loads nor failed.
3. raak: `useCaptureProjects` reads `listStateOf(['organization', 'workspace', 'project'])` and `WorkspacesGrid` reads `listStateOf(['project'])`; their own `useChannelListQueries` calls go.
4. projectcampus: `MilestoneBox` reads `listStateOf(['project'])`; its own `useChannelListQueries` call goes.
5. `<ErrorBoundary fallbackRender={errorPlaceholderFallback}>` becomes `<ReadBoundary>`, with the `Suspense` outside it; `resetKeys={[id]}` becomes `key={id}`.
6. projectcampus: the search page passes `{ meta: inPlaceErrorMeta(), placeholderData: keepPreviousData }` to `useChannelListQueries` and dims its results while `isPlaceholderData`.
7. A `LazyBlockNoteFullHtml.preload()` beside a `useStaticDocumentsReady` in the same view goes: the hook loads the renderer itself. One in a loader stays, since it starts earlier.

## Verify

Open the menu, and each view that lists or counts menu rows, while one channel list responds with a 500. Expect the failure with a retry where its rows would stand, and no text that says there are none.

```sh
pnpm check
```
