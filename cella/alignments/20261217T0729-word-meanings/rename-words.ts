// review:reviewed

/**
 * Codemod: renames the exports whose words carried several meanings, and re-points the import paths of the files
 * that moved with them.
 *
 * `PATHS` maps an old module specifier to its new one; a key that starts with `/` matches the end of a relative
 * specifier. `EXPORTS` maps an old export to its new name and the module it comes from, at its new path, as an exact
 * specifier or a pattern for a relative one. A name is renamed in a file whose import or re-export lists it from
 * that module: as a whole word through the file, or only in the import when the import gives it another local
 * name. A file that holds the word and names the module without such an import (a `vi.mock` factory, a namespace
 * import) is listed as `by hand`. `inventory` lists the same without writing, and a second run changes nothing.
 *
 * It renames no property, option or config key: the README's manual steps name those.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/rename-words.ts inventory frontend/src backend cdc yjs shared
 *   pnpm exec tsx cella/alignments/<id>/rename-words.ts rewrite   frontend/src backend cdc yjs shared
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'alignments']);
const CODE = new Set(['.ts', '.tsx', '.mts', '.mdx']);

const PATHS: Record<string, string> = {
  '#/db/host-columns': '#/db/bound-host-columns',
  '#/db/audited-columns': '#/db/recorded-columns',
  '#/lib/write-context': '#/lib/write-provenance',
  '#/middlewares/guard/sign-in-policy': '#/middlewares/guard/sign-in-methods',
  '#/modules/auth/flows/lti/operations/admit-lti-person': '#/modules/auth/flows/lti/roster/operations/provision-lti-person',
  '#/modules/entities/stream/versioned-signals': '#/modules/entities/stream/counted-signals',
  '#/modules/entities/stream/change-bundles': '#/modules/entities/stream/held-changes',
  '#/modules/requests/requests-db': '#/modules/submissions/submissions-db',
  '#/modules/requests/requests-handlers': '#/modules/submissions/submissions-handlers',
  '#/modules/requests/requests-mocks': '#/modules/submissions/submissions-mocks',
  '#/modules/requests/requests-module': '#/modules/submissions/submissions-module',
  '#/modules/requests/requests-queries': '#/modules/submissions/submissions-queries',
  '#/modules/requests/requests-routes': '#/modules/submissions/submissions-routes',
  '#/modules/requests/requests-schema': '#/modules/submissions/submissions-schema',
  '#/modules/requests/operations/create-request': '#/modules/submissions/operations/create-submission',
  '#/modules/requests/operations/delete-requests': '#/modules/submissions/operations/delete-submissions',
  '#/modules/requests/operations/get-requests': '#/modules/submissions/operations/get-submissions',
  '#/modules/auth/flows/sso/operations/connect-sso-identity': '#/modules/auth/flows/sso/operations/add-sso-identity',
  '#/modules/auth/flows/sso/operations/spend-connect-token': '#/modules/auth/flows/sso/operations/spend-add-identity-token',
  '#/modules/me/operations/get-connected-apps': '#/modules/me/operations/get-authorized-apps',
  '#/modules/me/operations/revoke-connected-app': '#/modules/me/operations/revoke-authorized-app',
  '#/modules/user/operations/claim-email': '#/modules/user/operations/collect-email-invitations',
  '#/permissions/view-read-status': '#/permissions/lane-status',
  '#/permissions/read-class': '#/permissions/reader-class',
  '#/permissions/visible-people': '#/permissions/readable-people',
  '#/utils/system-access': '#/utils/system-admin-address',
  '/emails/templates/request-was-sent-admin': '/emails/templates/submission-was-sent-admin',
  '/emails/templates/request-was-sent': '/emails/templates/submission-was-sent',
  '~/modules/common/form/draft-store': '~/modules/common/form/unsaved-store',
  '~/modules/common/form/refused-drafts': '~/modules/common/form/refused-values',
  '~/modules/common/form/use-form-with-draft': '~/modules/common/form/use-form-with-unsaved',
  '~/modules/entities/context-roles': '~/modules/entities/channel-roles',
  '~/modules/me/connected-apps-list': '~/modules/me/authorized-apps-list',
  '~/modules/requests/delete-requests': '~/modules/submissions/delete-submissions',
  '~/modules/requests/query': '~/modules/submissions/query',
  '~/modules/requests/requests-module': '~/modules/submissions/submissions-module',
  '~/modules/requests/search-params-schemas': '~/modules/submissions/search-params-schemas',
  '~/modules/requests/table/requests-bar': '~/modules/submissions/table/submissions-bar',
  '~/modules/requests/table/requests-columns': '~/modules/submissions/table/submissions-columns',
  '~/modules/requests/table/requests-table': '~/modules/submissions/table/submissions-table',
  '~/modules/requests/types': '~/modules/submissions/types',
  '~/modules/requests/waitlist-form': '~/modules/submissions/waitlist-form',
  '~/query/writes/resource-error': '~/query/writes/entity-error',
  'shared/telemetry/service-identity': 'shared/telemetry/service-name',
};

type Module = string | readonly string[] | RegExp;

const testHelpers = /(^|\/)helpers$/;
const emailsIndex = /(^|\/)emails$/;

/**
 * Old export to its new name and the module it comes from, at its new path. Order matters where one new name is
 * another's old one: `ChannelRole` becomes `DeclaredChannelRole` before `ContextRole` becomes `ChannelRole`.
 */
const EXPORTS: [from: string, to: string, module: Module][] = [
  // A lane is an organization and a product type a client syncs.
  ['viewReadStatus', 'laneStatus', '#/permissions/lane-status'],
  ['ViewReadStatus', 'LaneStatus', '#/permissions/lane-status'],
  ['readClassOf', 'readerClassOf', '#/permissions/reader-class'],
  ['CatchupView', 'CatchupLane', ['#/schemas', '#/schemas/stream-schemas']],
  ['CatchupOrganizationSummary', 'CatchupOrganization', ['#/schemas', '#/schemas/stream-schemas']],
  ['recordViewRead', 'recordReadableRows', '#/core/list-read-check'],
  ['requireReadThroughView', 'requireReadableRows', '#/core/list-read-check'],
  ['personalViewKeys', 'memberSettingKeys', '#/modules/memberships/memberships-schema'],
  ['PersonalViewKey', 'MemberSettingKey', '#/modules/memberships/memberships-schema'],
  ['View', 'Lane', '~/query/sync/sync-store'],
  ['catchupViews', 'catchupLanes', '~/query/sync/sync-store'],
  ['invalidateView', 'invalidateLane', '~/query/sync/sync-cursor'],
  ['ViewRange', 'LaneRange', '~/query/sync/sync-cursor'],
  ['isOpaqueView', 'isOpaqueLane', '~/query/sync/sync-cursor'],
  ['noteOpaqueView', 'noteOpaqueLane', '~/query/sync/sync-cursor'],
  ['forgetOpaqueViews', 'forgetOpaqueLanes', '~/query/sync/sync-cursor'],
  ['flushViewNow', 'flushLaneNow', '~/query/sync/fetch-prioritizer'],
  ['spreadSlot', 'spreadMoment', '~/query/sync/fetch-prioritizer'],
  ['declareViewsFromMemberships', 'declareLanesFromMemberships', '~/query/sync/catchup'],
  ['isDefaultListView', 'hasDefaultFilters', '~/query/lists/create-query-keys'],

  // A counter is a number the system bumps; a version is a release or a shape a person raises.
  ['VersionedSignal', 'CountedSignal', '#/modules/entities/stream/counted-signals'],
  ['versionedSignalsOf', 'countedSignalsOf', '#/modules/entities/stream/counted-signals'],
  ['signalVersionPrefix', 'signalCounterPrefix', '#/modules/entities/counter-keys'],
  ['setSignalVersion', 'setSignalCounter', '~/query/sync/sync-store'],
  ['signalVersionOf', 'signalCounterOf', '~/query/sync/sync-store'],
  ['findYjsDocumentGeneration', 'findYjsDocumentSeedId', '#/modules/yjs/yjs-queries'],
  ['adoptGeneration', 'adoptSeedId', '~/modules/common/yjs/connection-state'],
  ['createServerStxStamping', 'createServerStxWithTimestamps', '#/core/stx/create-server-stx'],
  ['detailSeed', 'primedDetail', '~/query/lists/find-in-list-cache'],

  // `live` means realtime: what has not ended is active, a row not deleted existing.
  ['findLiveSession', 'findActiveSession', '#/modules/auth/core/sessions/sessions-queries'],
  ['findLiveSessionsHeldByUser', 'findActiveSessionsHeldByUser', '#/modules/auth/core/sessions/sessions-queries'],
  ['liveSessionWhere', 'activeSessionWhere', '#/modules/auth/core/sessions/sessions-queries'],
  ['countLiveApiKeys', 'countActiveApiKeys', '#/modules/service-accounts/service-accounts-queries'],
  ['countLiveBundlesOf', 'countActiveBundlesOf', '#/modules/bundle/bundle-queries'],
  ['liveBundlesPerCreator', 'activeBundlesPerCreator', '#/modules/bundle/operations/create-bundle'],
  ['countLiveSystemInvitations', 'countActiveSystemInvitations', ['#/modules/auth/core', '#/modules/auth/core/tokens/tokens-queries']],
  ['hasLiveSystemInvitationToken', 'hasActiveSystemInvitationToken', '#/modules/auth/core/tokens/tokens-queries'],
  ['findLiveCookieToken', 'findActiveCookieToken', '#/modules/auth/core/tokens/token-lifecycle'],
  ['findLiveGrantBindings', 'findActiveGrantBindings', '#/modules/oauth-server/oauth-server-queries'],
  ['findLiveAttachmentKeys', 'findExistingAttachmentKeys', '#/modules/attachment/attachment-queries'],
  ['liveRowColumns', 'existingRowColumns', 'shared/testing/unbound-columns'],
  ['liveRows', 'existingRows', '~/query/lists/infinite-query-options'],
  ['isLiveSession', 'isActiveSession', '~/modules/auth/account/session-tile'],

  // A draft is an unpublished row or an invitation that waits for its channel's publish; a form keeps unsaved values.
  ['emailHeldInvitations', 'emailDraftInvitations', '#/modules/memberships/operations/email-invitations'],
  ['releaseHeldInvitations', 'releaseDraftInvitations', '#/modules/memberships/invitations-queries'],
  ['isHeldInvitation', 'isDraftInvitation', '#/modules/memberships/helpers/membership-helpers'],
  ['readHeldMagicLink', 'readPendingMagicLink', '#/modules/auth/flows/magic/operations/magic-link-browser'],
  ['heldMagicLinkQueryOptions', 'pendingMagicLinkQueryOptions', '~/modules/auth/query'],
  ['useInviteFormDraft', 'useInviteForm', '~/modules/user/invite/invite-submit'],
  ['draftStore', 'unsavedStore', '~/modules/common/form/unsaved-store'],
  ['useDraftStore', 'useUnsavedStore', '~/modules/common/form/unsaved-store'],
  ['useFormWithDraft', 'useFormWithUnsaved', '~/modules/common/form/use-form-with-unsaved'],
  ['landRefusedDrafts', 'landRefusedValues', '~/modules/common/form/refused-values'],
  ['holdRefusedDrafts', 'holdRefusedValues', '~/modules/common/form/refused-values'],
  ['restoreRefusedDraft', 'restoreRefusedValues', '~/modules/common/form/refused-values'],
  ['draftFormMeta', 'unsavedFormMeta', '~/modules/common/form/refused-values'],
  ['draftFormIdOf', 'unsavedFormIdOf', '~/modules/common/form/refused-values'],

  // Held changes, field operations, and a row put back after a refused write.
  ['closeChangeBundles', 'sendHeldChangesOnStop', '#/modules/entities/stream/held-changes'],
  ['bundleChange', 'sendOrHoldChange', '#/modules/entities/stream/held-changes'],
  ['changeBundleMs', 'changeHoldMs', '#/modules/entities/stream/held-changes'],
  ['resolveUpdateOps', 'resolveFieldOps', '#/core/stx/resolve-update'],
  ['resolveServerUpdateOps', 'resolveServerFieldOps', '#/core/stx/resolve-update'],
  ['UpdateOps', 'FieldOps', 'shared/sync/fold-updates'],
  ['restoreRow', 'putBackRow', '~/query/writes/product-update'],
  ['restoreDeletedRows', 'putBackDeletedRows', '~/query/writes/product-delete'],

  // A write transaction carries its provenance; `context` keeps LTI's and React's senses.
  ['WriteContext', 'WriteProvenance', '#/modules/activities/activity-messages'],
  ['writeContextSchema', 'writeProvenanceSchema', '#/modules/activities/activity-messages'],
  ['ActivityContext', 'SourceDetails', '#/modules/activities/activity-messages'],
  ['currentWriteContext', 'currentWriteProvenance', '#/lib/write-provenance'],
  ['writeContextMessage', 'writeProvenanceMessage', '#/lib/write-provenance'],
  ['writeContextEmit', 'writeProvenanceEmit', '#/db/tenant-transaction-opening'],
  ['noteContextOpened', 'noteProvenanceOpened', '#/db/write-transaction'],
  ['activityContextPrefix', 'provenancePrefix', 'shared/sync/replication'],
  ['ChannelRole', 'DeclaredChannelRole', 'shared/config-builder/entity-hierarchy'],
  ['ContextRole', 'ChannelRole', 'shared/tools-config'],
  ['heldContextRoles', 'heldChannelRoles', '~/modules/entities/channel-roles'],
  ['auditOnlyColumns', 'unsentActivityColumns', '#/modules/activities/activities-schema'],
  ['auditedColumnsByTable', 'recordedColumnsByTable', '#/db/recorded-columns'],
  ['channelAuditedColumns', 'channelRecordedColumns', '#/db/recorded-columns'],
  ['hostColumnOf', 'boundHostColumnOf', '#/db/bound-host-columns'],

  // A record is a stored entry of a named kind.
  ['SyncRecord', 'SyncCheckpoint', '~/query/sync/sync-store'],
  ['resetSyncRecord', 'resetSyncCheckpoint', '~/query/sync/sync-store'],
  ['restoreSyncRecord', 'restoreSyncCheckpoint', '~/query/sync/sync-store'],
  ['PersistedQueryRecord', 'PersistedQueryEntry', '~/query/local-user-db'],
  ['PersistedMetaRecord', 'PersistedMetaEntry', '~/query/local-user-db'],
  ['YDocRecord', 'YDocEntry', '~/query/local-user-db'],
  ['YDocUpdateRecord', 'YDocUpdateEntry', '~/query/local-user-db'],
  ['ParkedYDocRecord', 'ParkedYDocEntry', '~/query/local-user-db'],
  ['RetentionRecord', 'RetentionDataKind', 'shared/retention-schedule'],
  ['retentionRecords', 'retentionDataKinds', '~/modules/docs/retention-schedule'],
  ['publishRowsRemoved', 'emitRowsRemoved', '~/query/sync/sync-events'],
  ['publishSyncedRows', 'emitSyncedRows', '~/query/sync/sync-events'],
  ['publishRowsMissed', 'emitRowsMissed', '~/query/sync/sync-events'],

  // Who may act: database logins, visitors, share links, readers.
  ['getAdminDb', 'getMaintenanceDb', '#/db/db'],
  ['adminDb', 'maintenanceDb', testHelpers],
  ['publicTenantRead', 'visitorTenantRead', '#/db/tenant-transaction'],
  ['sharedRangeAnswers', 'keptRangeAnswers', '#/middlewares/range-answers'],
  ['userReadShare', 'userReadFraction', 'shared/sync/sync-pace'],
  ['createResourceError', 'createEntityError', '~/query/writes/entity-error'],
  ['StepUpTier', 'StepUpKind', ['#/modules/auth/core', '#/modules/auth/core/step-up/helpers/step-up']],
  ['stepUpTiers', 'stepUpKinds', '#/modules/auth/core/step-up/helpers/step-up'],
  ['publicSharingOn', 'shareLinksOn', '~/modules/share/share-status'],
  ['requireTenantPublicSharing', 'requireTenantShareLinks', '#/modules/tenants/tenant-restrictions'],
  ['isSystemAccessAllowed', 'isSystemAdminAddress', '#/utils/system-admin-address'],
  ['requireSystemAccess', 'requireSystemAdminAddress', '#/modules/auth/core/sessions/operations/create-session'],
  ['visibleUsersWhere', 'readableUsersWhere', '#/permissions/readable-people'],
  ['VisibleTo', 'PeopleReader', '#/permissions/readable-people'],
  ['peopleVisibleTo', 'peopleReaderOf', '#/permissions/readable-people'],
  ['admitLtiPerson', 'provisionLtiPerson', '#/modules/auth/flows/lti/roster/operations/provision-lti-person'],
  ['LtiAdmission', 'LtiProvisioning', '#/modules/auth/flows/lti/roster/operations/provision-lti-person'],

  // Identity: collecting invitations, creators, secrets, names.
  ['claimEmailForUser', 'collectEmailInvitations', '#/modules/user/operations/collect-email-invitations'],
  ['bindInvitations', 'collectInvitations', '#/modules/memberships/invitations-queries'],
  ['bindInvitationsByEmail', 'collectInvitationsByEmail', '#/modules/memberships/invitations-queries'],
  ['findClaimableInvitation', 'findCollectableInvitation', '#/modules/memberships/invitations-queries'],
  ['KeyWithIssuer', 'KeyWithCreator', '#/modules/service-accounts/helpers/api-key'],
  ['serviceIdentity', 'serviceName', 'shared/telemetry/service-name'],
  ['ServiceIdentity', 'ServiceTelemetry', 'shared/telemetry/service-name'],
  ['embeddedSessionToken', 'embeddedSessionSecret', '~/lib/embedded-context'],
  ['keepEmbeddedSessionToken', 'keepEmbeddedSessionSecret', '~/lib/embedded-context'],
  ['setSessionBaggage', 'setPageSessionBaggage', '~/lib/monitoring'],
  ['LegalSubject', 'LegalPageId', '~/modules/legal/legal-config'],
  ['legalSubjects', 'legalPageIds', '~/modules/legal/legal-config'],
  ['defaultLegalSubject', 'defaultLegalPageId', '~/modules/legal/legal-config'],
  ['authHealthSchema', 'signInOfferSchema', '#/modules/auth/core/general/general-schema'],
  ['authHealthQueryOptions', 'signInOfferQueryOptions', '~/modules/auth/query'],
  ['connectSsoIdentity', 'addSsoIdentity', '#/modules/auth/flows/sso/operations/add-sso-identity'],
  ['spendConnectToken', 'spendAddIdentityToken', '#/modules/auth/flows/sso/operations/spend-add-identity-token'],
  ['deleteConnectedIdentities', 'deleteSsoIdentities', '#/modules/user/identities-queries'],
  ['mockConnectedApp', 'mockAuthorizedApp', '#/modules/me/me-mocks'],
  ['connectedAppParamSchema', 'authorizedAppParamSchema', '#/modules/me/me-schema'],
  ['connectedAppSchema', 'authorizedAppSchema', '#/modules/me/me-schema'],
  ['ConnectedApp', 'AuthorizedApp', '#/modules/me/me-schema'],
  ['getConnectedAppsOp', 'getAuthorizedAppsOp', '#/modules/me/operations/get-authorized-apps'],
  ['revokeConnectedAppOp', 'revokeAuthorizedAppOp', '#/modules/me/operations/revoke-authorized-app'],
  ['ConnectedAppsList', 'AuthorizedAppsList', '~/modules/me/authorized-apps-list'],
  ['AccountConnectedAppsCard', 'AccountAuthorizedAppsCard', '~/modules/me/account-tools'],
  ['meConnectedAppsQueryOptions', 'meAuthorizedAppsQueryOptions', '~/modules/me/query'],
  ['useRevokeConnectedAppMutation', 'useRevokeAuthorizedAppMutation', '~/modules/me/query'],

  // A stored contact, info or waitlist row is a submission.
  ['requestKinds', 'submissionKinds', '#/modules/submissions/submissions-db'],
  ['requestsTable', 'submissionsTable', '#/modules/submissions/submissions-db'],
  ['RequestModel', 'SubmissionModel', '#/modules/submissions/submissions-db'],
  ['requestRoutes', 'submissionRoutes', '#/modules/submissions/submissions-routes'],
  ['requestHandlers', 'submissionHandlers', '#/modules/submissions/submissions-handlers'],
  ['requestSchema', 'submissionSchema', '#/modules/submissions/submissions-schema'],
  ['requestCreateBodySchema', 'submissionCreateBodySchema', '#/modules/submissions/submissions-schema'],
  ['requestListQuerySchema', 'submissionListQuerySchema', '#/modules/submissions/submissions-schema'],
  ['mockRequestResponse', 'mockSubmissionResponse', '#/modules/submissions/submissions-mocks'],
  ['mockRequestsPageResponse', 'mockSubmissionsPageResponse', '#/modules/submissions/submissions-mocks'],
  ['insertRequest', 'insertSubmission', '#/modules/submissions/submissions-queries'],
  ['findRequestsPage', 'findSubmissionsPage', '#/modules/submissions/submissions-queries'],
  ['deleteRequestsByIds', 'deleteSubmissionsByIds', '#/modules/submissions/submissions-queries'],
  ['stampWaitlistRequestEmailed', 'stampWaitlistSubmissionEmailed', '#/modules/submissions/submissions-queries'],
  ['createRequestOp', 'createSubmissionOp', '#/modules/submissions/operations/create-submission'],
  ['deleteRequestsOp', 'deleteSubmissionsOp', '#/modules/submissions/operations/delete-submissions'],
  ['getRequestsOp', 'getSubmissionsOp', '#/modules/submissions/operations/get-submissions'],
  ['requestResponseEmail', 'submissionResponseEmail', emailsIndex],
  ['requestReceivedEmail', 'submissionReceivedEmail', emailsIndex],
  ['RequestKind', 'SubmissionKind', /(^|\/)emails\/templates\/submission-was-sent$/],
  ['failRequestInserts', 'failSubmissionInserts', testHelpers],
  ['useCreateRequestMutation', 'useCreateSubmissionMutation', '~/modules/submissions/query'],
  ['useDeleteRequestMutation', 'useDeleteSubmissionMutation', '~/modules/submissions/query'],
  ['requestsListQueryOptions', 'submissionsListQueryOptions', '~/modules/submissions/query'],
  ['fetchRequestsForExport', 'fetchSubmissionsForExport', '~/modules/submissions/query'],
  ['DeleteRequests', 'DeleteSubmissions', '~/modules/submissions/delete-submissions'],
  ['RequestsTable', 'SubmissionsTable', '~/modules/submissions/table/submissions-table'],
  ['RequestsTableBar', 'SubmissionsTableBar', '~/modules/submissions/table/submissions-bar'],
  ['requestsSearchDefaults', 'submissionsSearchDefaults', '~/modules/submissions/search-params-schemas'],
  ['requestsRouteSearchParamsSchema', 'submissionsRouteSearchParamsSchema', '~/modules/submissions/search-params-schemas'],
  ['RequestsRouteSearchParams', 'SubmissionsRouteSearchParams', '~/modules/submissions/types'],

  // Pages, slices, fetches, ranks and threads.
  ['PageWindow', 'PageSlice', '#/utils/list-page'],
  ['windowOf', 'sliceOf', '#/utils/list-page'],
  ['WindowRows', 'SliceRows', '#/db/utils/list-total'],
  ['seqRangeRead', 'seqRangeFetch', '#/utils/seq-range'],
  ['AttachmentPlacement', 'AttachmentHomeIds', '~/modules/attachment/types'],
  ['inRoleOrder', 'inRoleRank', 'shared/testing/policies'],
  ['findVerifiedEmails', 'findProvenEmails', '#/modules/system/system-queries'],
  ['findContextNames', 'findThreadNames', '#/modules/notification/notification-sources'],
  ['textDocument', 'textDescription', /(^|\/)description-document$/],
];

const filesBelow = (root: string): string[] =>
  readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : filesBelow(path);
    return CODE.has(extname(entry.name)) ? [path] : [];
  });

const movedPath = (specifier: string) => {
  const exact = PATHS[specifier];
  if (exact) return exact;
  for (const [from, to] of Object.entries(PATHS)) {
    if (from.startsWith('/') && specifier.endsWith(from)) return specifier.slice(0, -from.length) + to;
  }
  return specifier;
};

const matches = (specifier: string, module: Module) => {
  if (typeof module === 'string') return specifier === module;
  if (module instanceof RegExp) return module.test(specifier);
  return module.includes(specifier);
};

const quotedSpecifier = /(['"])([^'"\n]+)\1/g;
const namedImport = /\b(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\2/g;

/** The specifiers a file imports from, by the names its named imports and re-exports list, with their local names. */
const namedImports = (source: string) =>
  [...source.matchAll(namedImport)].flatMap(([clause, list, , specifier]) =>
    list
      .split(',')
      .map((part) => part.trim().replace(/^type\s+/, ''))
      .filter(Boolean)
      .map((part) => {
        const [imported, local] = part.split(/\s+as\s+/);
        return { clause, specifier, imported, aliased: local !== undefined && local !== imported };
      }),
  );

const { positionals } = parseArgs({ allowPositionals: true });
const [mode, ...roots] = positionals;
if ((mode !== 'inventory' && mode !== 'rewrite') || !roots.length) {
  console.error('Usage: rename-words.ts <inventory|rewrite> <roots…>');
  process.exit(1);
}

let changed = 0;
for (const file of roots.flatMap(filesBelow)) {
  const source = readFileSync(file, 'utf8');
  const found: string[] = [];
  const byHand: string[] = [];

  let result = source.replace(quotedSpecifier, (whole, quote: string, specifier: string) => {
    const moved = movedPath(specifier);
    if (moved === specifier) return whole;
    found.push(specifier);
    return `${quote}${moved}${quote}`;
  });

  for (const [from, to, module] of EXPORTS) {
    const word = new RegExp(`\\b${from}\\b`, 'g');
    if (!word.test(result)) continue;
    const imports = namedImports(result).filter((entry) => entry.imported === from && matches(entry.specifier, module));
    if (!imports.length) {
      const namesModule = [...result.matchAll(quotedSpecifier)].some(([, , specifier]) => matches(specifier, module));
      if (namesModule) byHand.push(from);
      continue;
    }
    if (imports.some((entry) => !entry.aliased)) result = result.replace(word, to);
    else for (const { clause } of imports) result = result.replace(clause, clause.replace(word, to));
    found.push(from);
  }

  if (byHand.length) console.info(`by hand  ${file}: ${byHand.join(', ')}`);
  if (result === source) continue;
  changed += 1;
  console.info(`${mode === 'rewrite' ? 'rewrote ' : 'would   '} ${file}: ${found.join(', ')}`);
  if (mode === 'rewrite') writeFileSync(file, result);
}
console.info(`${changed} files ${mode === 'rewrite' ? 'rewritten' : 'to rewrite'}`);
