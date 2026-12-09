---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: NoRowsComponent, trailingBlock, iconOverride, excludeMediaBlockTypes, compactable, alwaysShow
---

# Prop tidies: editor, table, board, form field and tile props take one name and a fitting default

`DataTable` takes `emptyContent` and virtualizes by default, an editor keeps no trailing block unless it passes
`trailingBlock`, one `excludeBlockTypes` holds media blocks too, and `BoardLayout` reorders when it gets
`onPanelReorder`. `DeleteItems` takes `onDeleted`, `ToolCard` takes `formContainerId`, `AvatarFormField` takes
`control`, `SelectRoleRadio` requires `options`, and `EntityGridBar` takes `roleFilter` as an entity type.

## What & why

Props that every site passed with one value, two props that held one concept, and names that told history:
`NoRowsComponent`, `enableVirtualization`, `trailingBlock` (default true), `excludeMediaBlockTypes`, `reorderable`,
`panelFade`, `fallbackLabel`, `callback`, `unsaved` with `id`, `iconLabel`, `iconBadge`, `iconColor`, `textColor`,
`iconOverride`, `compactable`, `alwaysShow`, `buttonClassName` and `preferredVariant`. Each now has one name, or goes.

## Blast radius

Frontend only: an app's own tables, editors, boards, grids, delete forms, settings cards and their tests. Steps 1 and
2 are the ones a typecheck misses: a `NoRowsComponent` inside a `{...{}}` spread and an editor that omits
`trailingBlock`. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `DataTable` takes `emptyContent` for `NoRowsComponent`, which a `{...{}}` spread passes unchecked. raak `organization/table/organizations-table.tsx:61`; projectcampus `course/table/courses-table.tsx:83`, `course-section/table/course-sections-table.tsx:84`, `milestone/deliverables-sheet.tsx:149,163`, `milestone/submissions-sheet.tsx:162,176`.
2. `trailingBlock` defaults to false: drop `trailingBlock: false`, and an editor that keeps an empty paragraph after its last block passes `trailingBlock`. projectcampus `item/create-item-form.tsx:166` and `material/create-material-form.tsx:92` omit it today.
3. `DataTable.enableVirtualization` defaults to true: drop `enableVirtualization: true`; a short table inside a page keeps `enableVirtualization={false}`. raak `label/primary-labels-card.tsx:242`.
4. `excludeMediaBlockTypes` merges into `excludeBlockTypes`. raak `label/label-description-form.tsx:36-37`.
5. `BoardLayout` drops `reorderable` and `panelFade` (always `marked`): pass `onPanelReorder` only to a reorderable board. raak `task/board/workspace-board.tsx:66-67`, `task/board/project-board.tsx:26-27` (`onPanelReorder={publicView ? undefined : …}`).
6. `PanelDragHandleButton` drops `fallbackLabel`: `name` labels the button. raak `task/panel/task-panel-header.tsx:100,115`.
7. `DeleteItems` takes `onDeleted: () => void` for `callback` and drops `onCancel`; a wrapper's `Pick<DeleteItemsProps, 'callback'>` picks `'onDeleted'`. raak `project/delete-projects.tsx`, `label/delete-labels.tsx`, `project/table/projects-bar.tsx:38`; projectcampus `course/`, `course-section/`, `comment/`, `deliverable/`, `item/`, `material/` delete forms.
8. `ToolCard` takes `formContainerId` for `unsaved id=`. projectcampus `course/settings-tools.tsx:37`, `course-section/settings-tools.tsx:37`, `project/settings-tools.tsx:37`.
9. `AvatarFormField` takes `control={form.control}` for `form` and drops `label`, which it derives from the entity type. raak `project/update-project-form.tsx:62`; projectcampus `course/update-course-form.tsx:66`, `course-section/update-course-section-form.tsx:66`.
10. `SelectRoleRadio` requires `options` and drops `entityType` and `label`: pass `hierarchy.getRoles(entityType)` and label it with the field's `FormLabel`. A copy of `ui/tests/base-ui-wiring.test.tsx` follows.
11. `EntityGridBar` drops `entityType`; `roleFilter` is the entity type whose roles it filters by, absent for none, and `hideWhenFew` replaces `alwaysShow` inverted. raak `project/projects-grid.tsx:43`; projectcampus `course/courses-grid.tsx:42`, `course-section/course-sections-grid.tsx:44`, `project/projects-grid.tsx:63`.
12. `ActorCell` drops `compactable`, always on. raak `project/table/projects-columns.tsx:149`; projectcampus `channel-tile/channel-table-columns.tsx:125,134`.
13. `ExpandableTile` drops `iconLabel` and `iconBadge`: put a `TileIconBadge` beside the icon in `icon`, and a label the icon carried into `title` as an `sr-only` span.
14. `Logo` drops `iconColor` and `textColor`: set `--logo-ink` on `className`, the mark alone through `[&>svg:first-child]:[--logo-ink:…]`. projectcampus `marketing/footer.tsx:93`, `marketing/nav.tsx:90`.
15. `NavItem.iconOverride` is `iconComponent`; `UserTheme` takes `className` for `buttonClassName` and always shows its tooltip. raak `demo/demo-bar.tsx:101,127`.
16. `resolveAttachmentUrl` and `useAttachmentUrl` take the variant as a required argument for `{ preferredVariant }`. raak `task/card/task-captures.tsx:46`.
17. `FocusView` drops `iconOnly`, always an icon button; `StruckText.struck`, `MethodLabel.off`, `ExplainedValue.enabled`, `FloatingNavButton.ariaLabel` and `MarketingLayout`'s `title` and `children` are required.

## Verify

`NoRowsComponent`, `excludeMediaBlockTypes`, `iconOverride`, `alwaysShow` and `trailingBlock: false` count zero in the
app's own files, and `compactable` stays only on `UserCell`. Each editor that showed an empty paragraph after its last
block still shows it.

```sh
pnpm check
```
