---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: listLtiInstallationTabs, ltiInstallationTabs, lti_tool_tabs, lti_tool_delete.tab, lti_tab_off, ltiContextsQueryOptions
---
<!-- review:unreviewed -->

# An installed app counts its tabs, and `listLtiInstallationTabs` is deleted

Own code that lists the tabs of an installed LTI tool reads the counts in `LtiInstallation.tabCounts`, or lists one channel's tabs with `listLtiTabs`. An own fixture of `LtiInstallation`, `ApiKey` or a listed LTI connection gets the new fields.

## What & why

An app can have a tab on thousands of pages, and its tile loaded and rendered every one. The tile now shows a count per channel type, and a tab is removed in the Tabs card of its own page. `LtiInstallation` gets `tabCounts`, `approvedBy`, `disabledAt` and `disabledBy`, `ApiKey` gets `revokedBy`, and `listLtiConnections` returns `contextCount`, `issueCount` and `importIssue`. A platform's tile lists only contexts whose last member import has an issue, through `hasImportIssue`.

## Blast radius

Apps that call `listLtiInstallationTabs`, or changed the tiles of the Integrations card. An app that shows `ImportState` sees a recorded issue before a missing member list. Bumps `clientCacheVersion`. No database change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `listLtiInstallationTabs`, `ltiInstallationTabsQueryOptions` and `GET /organizations/{organizationId}/lti-installations/{ltiInstallationId}/tabs` are deleted: read `tabCounts` of the installation.
2. Caught by the compiler. `ltiContextsQueryOptions` is `ltiContextIssuesQueryOptions` and returns only contexts with an import issue: an own list of every context calls `listLtiContexts` through a query of its own.
3. Caught by the compiler. The text keys `lti_contexts`, `lti_tool_tabs`, `lti_tool_delete.tab`, `lti_tool_delete.tab_counted`, `lti_tab_off` and `connected` are deleted: move one that own code uses to `common.app.json`.
4. Not caught by the compiler. An own translation of `confirm.remove_lti_tab` gets the app's name in `{{name}}`, where it was the page's name: translate it again.
5. An app that sets its own `clientCacheVersion` bumps it.

## Verify

`pnpm sdk`, then `pnpm check`.
