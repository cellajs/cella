---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: ChannelMoreMenu, hideOwnRole, useTabSheet
---
<!-- review:unreviewed -->

# An app chooses where a channel page shows the joined state, and Members can go in the More menu

`appConfig.navigation` requires `joinedState`: `'button'` shows the `JoinedButton` in the page header, `'moreMenu'` shows "Joined as …" and Leave in the page's More menu. The template chooses the button, lists no `more` tabs, and shows Settings as a tab again. A `more` list can now hold `members`.

## What & why

The More menu replaced the Joined button in every app, also where the menu held little else. Now `organization-page.tsx` passes both, `JoinedButton` as `panel` and `ChannelMoreMenu` as `more`, and `joinedState` decides which one shows the role. A More menu without tabs, tools or the joined state does not show.

A `more` list ignored a tab whose route validates its search, such as Members. A route with `localSearchInSheet` in its `staticData` is accepted: its list keeps its search in local state where `useOwnsPage` is false, as in the sheet. A profile opened from that sheet shows on top of it.

## Blast radius

Every app config that sets `navigation`. With `'button'`, also each app page that dropped its `JoinedButton` for `ChannelMoreMenu`: a member cannot leave from it until the button is back. An app's `more` lists stay as they are, except that a `members` in one now takes effect on the organization page. `useTabSheet` is `useTabSheetId`. No schema, API or cache change.

## Run

No script: manual.

## Manual steps

1. Add `joinedState` to `navigation` in the app's config:
   - `'button'` for an app without tabs in the More menu, as the template does, and for an app that always shows the button. This is the suggestion for raak and tracy.
   - `'moreMenu'` for an app that keeps the role in the menu beside its tabs: its pages stay as they are. This is a suggestion for projectcampus, and `'button'` works too.
2. With `'button'`, pass the `JoinedButton` as `panel` on each app page that sets `more`, for a viewer with a membership, as `organization/organization-page.tsx` does.
   - raak: `project-page.tsx`, under the `!isEmbedded` condition its `more` has.
   - tracy: `JoinProjectHeaderButton` returns it for a member, with the `redirectPath` that `ProjectMembershipControl` passed before it.
   - projectcampus, if it takes the button: drop `hideOwnRole` in `channel-membership-panel.tsx`.
3. raak removes `more: ['settings']` from `'organization.tabs'`: Settings is a tab again.
4. tracy puts Members and Settings in the More menu of an organization and of a project:
   - In `arrangements`, `'organization.tabs'` takes `more: ['members', 'settings']` beside its `hidden`, and `'project.tabs': { more: ['members', 'settings'] }` is new.
   - `project.$slug/members.tsx` adds `localSearchInSheet: true` to its `staticData`, and `ProjectMembersComponent` passes `ownsPage={useOwnsPage()}` to its `MembersTable`. Without the flag the tab stays in the bar.
   - `project-page.tsx` renders `<TabSheet channel={project} parentRouteId={projectLayoutId} options={tabOptions} />` beside its tabs. Without it a click on the menu row opens nothing.
   - The `navTab` of both project routes takes an `icon`, `UsersIcon` and `SettingsIcon`, as the organization's do.

A channel that stored its own `more` list keeps it. In the sheet the members table has no export, focus view or join date.

## Verify

Expect the role in one place on every channel page: the header with `'button'`, the More menu with `'moreMenu'`. In tracy, Members and Settings open as a sheet from the More menu of an organization and of a project.

```sh
! git grep -nE "useTabSheet\b" -- frontend/src
pnpm check
```
