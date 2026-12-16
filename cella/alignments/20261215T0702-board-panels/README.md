---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, b6ea2f31) -->

# Board panels read one context, and a panel group takes a key and a ref

A board panel reads `useBoardPanel()` where it read `usePanelCollapse()` and `usePanelDragHandle()`, and `BoardPanelContent` is gone. `ResizablePanelGroup` takes `key` and `ref` where it took `id` and `onReady`, `mustFit` and `fade` are gone, a `ResizablePanel` needs `collapsedWidth`, and `panelGlideDuration` comes from `~/modules/common/resizable-panels/panel-group`.

## What & why

Two contexts and a content wrapper per panel became one `BoardPanelContext` holding `panelId`, `onToggleCollapsed` and `reorder`. The panel group's state moved into `panel-group.ts`, and its API reaches the caller through the ref. The codemod renames `usePanelCollapse` and moves the `panelGlideDuration` import.

## Blast radius

An app with its own board or resizable panel layout. An app that only renders the template's boards is unaffected. No database or cache change.

## Run

No script: manual.

## Manual steps

1. `<BoardPanelContent isCollapsed={c} collapsedContent={x}>{children}</BoardPanelContent>` is `{c ? x : children}`.
2. `usePanelDragHandle()` is `useBoardPanel().reorder`, and `PanelCollapseContext` and `PanelDragHandleContext` are `BoardPanelContext`.
3. On `ResizablePanelGroup`, `id={x}` is `key={x}`, and `onReady={(api) => ...}` is `ref={apiRef}`, which receives the same `PanelGroupApi`.
4. Drop `mustFit` from `BoardLayout` and `ResizablePanelGroup` and `fade` from `ResizablePanel`, and give each `ResizablePanel` a `collapsedWidth`.

## Verify

```sh
pnpm check
```
