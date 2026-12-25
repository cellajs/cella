---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: TabDialog, useTabDialog, JoinedButton, tabDialog
---
<!-- review:unreviewed -->

# A channel page's More button opens its tabs in a sheet and holds the membership rows

`appConfig.navigation` requires `moreMenu` (`'header'` or `'tabs'`). A tabs slot's `dialogs` list is `more`: those tabs leave the tab bar for the page's More menu and open in a wide sheet on the right. A channel page sets `header.more` to `<ChannelMoreMenu channel={…} parentRouteId="…" />` from `~/modules/entities/channel-more-menu`, which takes over the `JoinedButton` in the header. `TabDialog` is `TabSheet`, and its history state key `tabDialog` is `tabSheet`.

## What & why

A settings tab is a place to visit now and then, not a view to work in. The More button keeps it out of the tab row and opens it beside the page, where `JoinedButton` sat. The menu also shows the membership rows ("Joined as …" and leave), a `membership` tool in the `<channel>.more` slot that `hidden` can leave out.

## Blast radius

Breaking for an app config that sets `navigation`, a channel page with `JoinedButton` in its header, and code or stored config using `dialogs`. Bumps `clientCacheVersion`: the `toolsConfig` response field is renamed. No database change.

Leaving from the More menu goes to `appConfig.defaultRedirectPath`: its membership rows take no `redirectPath`, and a page whose `JoinedButton` passed `redirectPath={null}` no longer keeps the user on it. A channel row stored with a `dialogs` list is no longer read: that channel follows the app's `more` list until its arrangement is saved again.

## Run

No script: manual.

## Manual steps

1. Add `moreMenu: 'header'` to `navigation` in the app's config.
2. Rename `dialogs` to `more` in `appConfig.arrangements` and in any channel `toolsConfig` the app writes. To keep Settings in the tab bar, leave `more` out of `'<channel>.tabs'`. A value widened with `as` gives no type error for the old key: the search under Verify finds it.
3. A channel page that renders `JoinedButton` in its header sets `header.more = <ChannelMoreMenu channel={c} parentRouteId="…" />` and drops the button, as `organization/organization-page.tsx` does.
   - A page that renders `PageHeader` itself passes the menu as its `more` prop.
   - Only `ChannelPageTabs` renders the `TabSheet` that opens a `more` tab. A page on `PageTabNav` alone lists no `more` tabs for its slot, or moves to `ChannelPageTabs`.
   - A header button that also joins stays for a viewer without a role: only the joined state moves into the menu.
   - A page with an action menu of its own keeps it: `ChannelMoreMenu` holds the `more` tabs and the membership rows.
4. A route's `navTab` can take `icon`, which the More menu draws beside the tab's name.
5. Code that read `useTabDialog`, `readTabDialog`, `tabDialogRedirect` or `history.state.tabDialog` reads `useTabSheet`, `readTabSheet`, `tabSheetRedirect` and `tabSheet`.

## Verify

```sh
! git grep -nE "TabDialog|tabDialog" -- frontend/src
! git grep -nE "dialogs: \[['\"]" -- shared backend/src frontend/src
pnpm check
```
