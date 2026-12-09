/**
 * Codemod: the template's services, files and functions take the words their docs pages define.
 *
 * `rewrite` renames every whole-word use of an old identifier (`IDENTIFIERS`) in a .ts, .tsx, .mts, .md, .mdx or
 * .jsonc file under the roots, comments and `vi.mock` factories included. It re-points an import specifier of a moved
 * file (`SPECIFIERS`: `#/…` for the backend, `shared/…` for shared) and a moved file named in prose with its `.ts`
 * extension (`NAMED`). It renames a module manifest's `scope: [...]` to `packages: [...]`. `inventory` lists the
 * same without writing. A second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/docs-vocabulary.ts inventory backend frontend shared
 *   pnpm exec tsx cella/alignments/<id>/docs-vocabulary.ts rewrite   backend frontend shared
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git', '.claude', '.scratch', '.todos']);
const SCANNED = new Set(['.ts', '.tsx', '.mts', '.md', '.mdx', '.jsonc']);

/** Old exported identifier to new, the SDK's operation names and their types included. */
const IDENTIFIERS: Record<string, string> = {
  ApiKeyType: "ApiKeyKind",
  AppWorker: "AppBackendService",
  AppWorkerService: "AppBackendServiceName",
  AttachmentSeedPlacement: "AttachmentSeedHome",
  BackendWorker: "BackendService",
  BatchUnifiedDeltaPlan: "FlushDeltaPlan",
  CdcWorkerHealth: "CdcHealthReport",
  CdcWorkerReport: "CdcReport",
  DerivedDocument: "DerivedDescription",
  DeviceInfo: "RequestDevice",
  FederationClientOptions: "FederationClientOpts",
  GetPendingMagicLinkData: "GetHeldMagicLinkData",
  GetPendingMagicLinkError: "GetHeldMagicLinkError",
  GetPendingMagicLinkErrors: "GetHeldMagicLinkErrors",
  GetPendingMagicLinkResponse: "GetHeldMagicLinkResponse",
  GetPendingMagicLinkResponses: "GetHeldMagicLinkResponses",
  GetPendingMfaData: "GetMfaChallengeData",
  GetPendingMfaError: "GetMfaChallengeError",
  GetPendingMfaErrors: "GetMfaChallengeErrors",
  GetPendingMfaResponse: "GetMfaChallengeResponse",
  GetPendingMfaResponses: "GetMfaChallengeResponses",
  GetTokenDataData: "GetRedeemedLinkData",
  GetTokenDataError: "GetRedeemedLinkError",
  GetTokenDataErrors: "GetRedeemedLinkErrors",
  GetTokenDataResponse: "GetRedeemedLinkResponse",
  GetTokenDataResponses: "GetRedeemedLinkResponses",
  HandleMcpData: "ReceiveMcpMessageData",
  HandleMcpError: "ReceiveMcpMessageError",
  HandleMcpErrors: "ReceiveMcpMessageErrors",
  HandleMcpResponse: "ReceiveMcpMessageResponse",
  HandleMcpResponses: "ReceiveMcpMessageResponses",
  HasFlagsConfig: "FeaturesConfig",
  HealthPush: "HealthReport",
  InvokeTokenData: "OpenLinkTokenData",
  InvokeTokenError: "OpenLinkTokenError",
  InvokeTokenErrors: "OpenLinkTokenErrors",
  InvokeTokenResponse: "OpenLinkTokenResponse",
  InvokeTokenResponses: "OpenLinkTokenResponses",
  LtiInstallationGrants: "UpdateLtiInstallationInput",
  MemberStatReads: "MemberCountReads",
  MembershipEntity: "MembershipChannel",
  ModuleScope: "ModulePackage",
  MutationPayload: "MutationRows",
  OAuthCookiePayload: "RoundTrip",
  OrgScopedEntityTable: "SeenProductTable",
  OrgSequenceGroup: "OrganizationSequenceGroup",
  OwnActivityColumns: "PerRowActivityColumns",
  PasskeyVerifyKind: "PasskeyVerifyPurpose",
  PendingEvent: "PendingChange",
  PendingItem: "PendingEntry",
  PlacedRow: "RowWithHome",
  PlacementHome: "HomeChannel",
  PlacementIssue: "HomeIssue",
  PlatformFetchOptions: "PlatformFetchOpts",
  PreviewLabeledShareLinkData: "OpenLabeledShareLinkData",
  PreviewLabeledShareLinkError: "OpenLabeledShareLinkError",
  PreviewLabeledShareLinkErrors: "OpenLabeledShareLinkErrors",
  PreviewLabeledShareLinkResponse: "OpenLabeledShareLinkResponse",
  PreviewLabeledShareLinkResponses: "OpenLabeledShareLinkResponses",
  PreviewShareLinkData: "OpenShareLinkData",
  PreviewShareLinkError: "OpenShareLinkError",
  PreviewShareLinkErrors: "OpenShareLinkErrors",
  PreviewShareLinkResponse: "OpenShareLinkResponse",
  PreviewShareLinkResponses: "OpenShareLinkResponses",
  ReadLtiMembersOptions: "ReadLtiMembersOpts",
  ResolvePlacementOptions: "ResolveRowHomeOptions",
  ResolvedPlacement: "ResolvedHome",
  ServiceAccountWithActivity: "ServiceAccountWithLastSeen",
  SurfaceArrangement: "SlotArrangement",
  TokenData: "RedeemedLink",
  TokenRecord: "TokenModel",
  TransformedUser: "ProviderProfile",
  UserWithActivity: "UserWithActorTimes",
  WorkerGrade: "HealthGrade",
  XTool: "XMcpTool",
  xTool: "xMcpTool",
  YjsDocScope: "YjsDocRef",
  activityAttrs: "activityAttributes",
  apiKeySafeColumns: "servedApiKeyColumns",
  appWorkerPaths: "appBackendServicePaths",
  appWorkerServices: "appBackendServiceNames",
  appWorkers: "appBackendServices",
  applyBatchUnifiedDeltas: "applyFlushDeltas",
  assumeNoSurfaces: "assumeNoArrangements",
  cdcAttrs: "cdcAttributes",
  cdcWebSocketServer: "cdcSocket",
  changeEvent: "tableChange",
  checkIdempotency: "findReplayedRows",
  checkPreconditions: "requirePreconditions",
  checkSlugAvailable: "slugIsFree",
  checkSlugsAvailable: "freeSlugs",
  claimMagicLinkHolder: "resolveMagicLinkAccount",
  claimSlot: "claimPortOffset",
  clearActorActivity: "clearActorTimes",
  compactRowData: "stripRowData",
  computeBatchUnifiedDeltas: "planFlushDeltas",
  countsAsSeenBy: "countsReadableBy",
  createInviteOp: "inviteUsersOp",
  createRejectionState: "createRefusalState",
  createReplicationService: "createReplicationClient",
  createWorkerLog: "createServiceLog",
  deleteBoundToken: "deleteTokenByCookie",
  deleteDanglingActors: "deleteActorsByIds",
  deleteDueTenant: "removeDueTenant",
  deriveDocument: "deriveDescription",
  deviceInfo: "requestDevice",
  dispatchChange: "sendChange",
  dispatchMoveOuts: "sendMoveOuts",
  documentLimitExceeded: "documentRefusal",
  downgradeEntity: "migrateRowBackward",
  enrollDevice: "recordDevice",
  ensureBooksStateRestored: "readSyncStateIfMissing",
  ensureQueues: "createQueues",
  ensureReplicationSlot: "provisionReplicationSlot",
  ensureSigningKeys: "mintMissingSigningKeys",
  ensureStreamSessionRecheck: "startStreamSessionRecheck",
  eventAttrs: "eventAttributes",
  eventLoopLagLimitsMs: "eventLoopDelayLimitsMs",
  extractStxData: "stxOf",
  filterWithRejection: "filterWithRefusal",
  findAttachmentsPaginated: "findAttachmentsPage",
  findBoundToken: "findTokenByCookie",
  findBundlesPaginated: "findBundlesPage",
  findChangedEntityDeltaIds: "findRangeIds",
  findConnectionEntry: "findConnectionWithOrganization",
  findInvitationsPaginated: "findInvitationsPage",
  findLiveBoundToken: "findLiveCookieToken",
  findMembersPaginated: "findMembersPage",
  findOpenableMagicLink: "readOpenableMagicLink",
  findRequestsPaginated: "findRequestsPage",
  findServerYjsUpdate: "findOutsideWrite",
  findServiceAccountsPaginated: "findServiceAccountsPage",
  findStaleDocuments: "findOrphanedLogs",
  findTenantsPaginated: "findTenantsPage",
  findUsersPaginated: "findUsersPage",
  generateApiKey: "mintApiKey",
  getActiveClientCount: "getJoinedSocketCount",
  getActiveDocumentCount: "getSessionCount",
  getBackendWorkers: "getBackendServices",
  getConnectionCount: "getSocketCount",
  getEventData: "getEventRow",
  getEventLoopLagMs: "getEventLoopDelayMs",
  getInlineTextFromBlock: "inlineTextFromBlock",
  getPendingMagicLink: "getHeldMagicLink",
  getPendingMfa: "getMfaChallenge",
  getSearchableTextFromBlock: "searchableTextFromBlock",
  getSearchableTextFromBlocks: "searchableTextFromBlocks",
  getSearchableTextFromUrl: "searchableTextFromUrl",
  getStepUpFacts: "findStepUpFacts",
  getTextFromBlock: "textFromBlock",
  getTokenData: "getRedeemedLink",
  getTokenDataOp: "getRedeemedLinkOp",
  gradeWorker: "gradeHealth",
  handleDataMessage: "collectMessage",
  handleLeave: "removeSocket",
  handleMagicLink: "signInWithMagicLink",
  handleMcp: "receiveMcpMessage",
  handleMcpMessage: "answerMcpMessage",
  handleMembershipInvitationOp: "answerInvitationOp",
  handleOAuthCallback: "runOAuthCallback",
  handleOAuthInitiation: "redirectToProvider",
  handleSsoCallback: "finishSso",
  hashRateLimitSubject: "hashRateLimitIdentifier",
  inUndeletedTenant: "undeletedTenantWhere",
  initiateMfa: "startMfaChallenge",
  inviteBodySchema: "inviteUsersBodySchema",
  invokeToken: "openLinkToken",
  isNoBot: "requireNoBot",
  liveSession: "liveSessionWhere",
  loadSigningJwks: "readSigningJwks",
  loadSubjectRows: "findSubjectRows",
  ltiTabClosure: "ltiTabRefusal",
  ltiTabClosures: "ltiTabRefusals",
  mapApiComponent: "gradeApi",
  mapCdcComponent: "gradeCdc",
  mapDatabaseComponent: "gradeDatabase",
  mapJobsComponent: "gradeJobs",
  mapProbeComponent: "gradeProbe",
  meAuthDataSchema: "meAuthSchema",
  memberStatProductTypes: "memberCountProductTypes",
  memberStatReads: "memberCountReads",
  membershipAsSeenBy: "membershipShownTo",
  messageRowSchema: "activityRowSchema",
  migrateCachedEntity: "migrateCachedRow",
  mockPaginated: "mockListPage",
  mockPaginatedAttachmentsResponse: "mockAttachmentsPageResponse",
  mockPaginatedBundlesResponse: "mockBundlesPageResponse",
  mockPaginatedChannelInvitationsResponse: "mockChannelInvitationsPageResponse",
  mockPaginatedInvitationsResponse: "mockInvitationsPageResponse",
  mockPaginatedMembersResponse: "mockMembersPageResponse",
  mockPaginatedOrganizationsResponse: "mockOrganizationsPageResponse",
  mockPaginatedRequestsResponse: "mockRequestsPageResponse",
  mockPaginatedServiceAccountsResponse: "mockServiceAccountsPageResponse",
  mockPaginatedTenantsResponse: "mockTenantsPageResponse",
  mockPaginatedUsersResponse: "mockUsersPageResponse",
  mockPendingEvent: "mockPendingChange",
  mockPendingSystemInvitesResponse: "mockSystemInvitationCountResponse",
  mockSystemInviteResponse: "mockInviteUsersResponse",
  mockTokenDataResponse: "mockRedeemedLinkResponse",
  notifyNewSignIn: "sendNewSignInMail",
  notifySignIn: "sendSignInMails",
  oauthCookiePayloadSchema: "roundTripSchema",
  ownActivityColumns: "perRowActivityColumns",
  ownDraftsAmong: "ownDraftsAmongWhere",
  paginationSchema: "listPageSchema",
  pendingEvent: "pendingChange",
  pendingMagicLinkQueryOptions: "heldMagicLinkQueryOptions",
  pendingMfaQueryOptions: "mfaChallengeQueryOptions",
  placementFieldsSchema: "homeFieldsSchema",
  previewLabeledShareLink: "openLabeledShareLink",
  previewShareLink: "openShareLink",
  probeWorker: "probeService",
  probedWorkers: "probedServices",
  processFlush: "recordAndHandOver",
  productLinkKeyPattern: "shareLabelPattern",
  provisionSsoUser: "createSsoAccount",
  pushHealth: "sendHealthReport",
  readBoundToken: "readCookieToken",
  recalculateCounters: "recountChannelCounters",
  recalculateViewCounts: "recountViewCounts",
  recordListRead: "recordViewRead",
  recordVerdict: "recordRefusal",
  refuseMessage: "dropMessage",
  refuseUnredeemable: "requireRedeemable",
  registerLinkHandler: "registerLinkOpener",
  relayUnseen: "catchUp",
  relayUnseenEverywhere: "catchUpEverySession",
  releaseReplacedImages: "deleteReplacedImages",
  requireLtiConnectionRoom: "requireLtiConnectionQuota",
  requireReadBuilder: "requireReadThroughView",
  resolveAssociatedMembershipRole: "resolveMenuParentRole",
  resolvePlacement: "resolveRowHome",
  restoreBooksState: "readSyncState",
  rotateTenantMemberBindings: "bumpTenantBindingsVersions",
  runCdcWorker: "runCdcService",
  scrubText: "redactText",
  scrubUrl: "redactUrl",
  seedAttachmentPlacements: "seedAttachmentHomes",
  serveApi: "servePublic",
  serviceBurstLimiter: "machineBurstLimiter",
  serviceGuard: "machineGuard",
  servingTenantRow: "tenantServesWhere",
  sessionSafeColumns: "servedSessionColumns",
  setSyncWorkerAway: "setSyncCdcAway",
  setUnseenRowHandler: "setCatchUpHandler",
  shutdownCdcWorker: "stopCdcService",
  shutdownMcpWorker: "stopMcpService",
  shutdownOauthWorker: "stopOauthService",
  shutdownYjsWorker: "stopYjsRelay",
  spendConnectPin: "spendConnectToken",
  stackSlotConfigs: "mergeSlotArrangements",
  stampDigestRun: "settleDigestWindow",
  startCdcWorker: "startCdc",
  startJobsWorker: "startJobsService",
  startMcpWorker: "startMcpService",
  startOauthWorker: "startOauthService",
  startYjsWorker: "startYjsRelay",
  stopCdcWorker: "stopCdc",
  subjectSegment: "keyPartOf",
  surfaceArrangement: "slotArrangement",
  systemInviteResponseSchema: "inviteUsersResponseSchema",
  systemPowerSql: "systemPowerWhere",
  tenantContext: "tenantWrite",
  tenantContextById: "tenantWriteById",
  tenantOfKind: "tenantKindWhere",
  tokenDataQueryOptions: "redeemedLinkQueryOptions",
  tokenWithDataSchema: "redeemedLinkSchema",
  transformGithubUserData: "transformGithubProfile",
  transformSocialUserData: "transformOidcClaims",
  updateLtiInstallationGrant: "updateLtiInstallation",
  validateConfirmMfaToken: "readMfaChallenge",
  validatePlacement: "validateHomeIds",
  verifyCategoryToken: "isCategoryToken",
  vetAddress: "requirePublicHost",
  withSurface: "withArrangement",
  workerAwayPing: "cdcAwayPing",
  workerEnvBase: "serviceEnvBase",
  workerHealthStaleMs: "cdcReportStaleMs",
  yjsMaxServerRowIds: "yjsMaxOutsideWriteIds",
};

/** Old import specifier of a moved file to new. */
const SPECIFIERS: Record<string, string> = {
  "#/core/schema-evolution/lens-seam": "#/core/schema-evolution/body-lenses",
  "#/db/tenant-context": "#/db/tenant-transaction",
  "#/lib/cdc-websocket": "#/lib/cdc-socket",
  "#/lib/device-info": "#/lib/request-device",
  "#/lib/health-helpers": "#/lib/health-grades",
  "#/lib/jobs-worker": "#/lib/jobs-service",
  "#/middlewares/guard/service-guard": "#/middlewares/guard/machine-guard",
  "#/middlewares/is-no-bot": "#/middlewares/require-no-bot",
  "#/middlewares/rate-limiter/helpers": "#/middlewares/rate-limiter/buckets",
  "#/mocks/mock-paginated": "#/mocks/mock-list-page",
  "#/modules/attachment/attachment-placement.app": "#/modules/attachment/attachment-seed-homes.app",
  "#/modules/attachment/operations/release-replaced-images": "#/modules/attachment/operations/delete-replaced-images",
  "#/modules/auth/core/devices/operations/enroll-device": "#/modules/auth/core/devices/operations/record-device",
  "#/modules/auth/core/devices/operations/notify-sign-in": "#/modules/auth/core/devices/operations/send-sign-in-mails",
  "#/modules/auth/core/invitations/operations/get-token-data": "#/modules/auth/core/invitations/operations/get-redeemed-link",
  "#/modules/auth/flows/magic/operations/handle-magic-link": "#/modules/auth/flows/magic/operations/sign-in-with-magic-link",
  "#/modules/auth/flows/oauth/helpers/transform-user-data": "#/modules/auth/flows/oauth/helpers/provider-profile",
  "#/modules/auth/flows/oauth/operations/handle-oauth-callback": "#/modules/auth/flows/oauth/operations/run-oauth-callback",
  "#/modules/auth/flows/oauth/operations/handle-oauth-initiation": "#/modules/auth/flows/oauth/operations/redirect-to-provider",
  "#/modules/auth/flows/oauth/operations/handle-oauth-verification": "#/modules/auth/flows/oauth/operations/oauth-verification-url",
  "#/modules/auth/flows/oauth/operations/spend-connect-pin": "#/modules/auth/flows/oauth/operations/spend-connect-token",
  "#/modules/auth/flows/sso/operations/provision-sso-user": "#/modules/auth/flows/sso/operations/create-sso-account",
  "#/modules/connections/operations/require-lti-connection-room": "#/modules/connections/operations/require-lti-connection-quota",
  "#/modules/entities/helpers/dispatch-to-stream": "#/modules/entities/helpers/send-to-stream",
  "#/modules/entities/stream/helpers": "#/modules/entities/stream/frames",
  "#/modules/links/link-preview-page": "#/modules/share-links/share-link-page",
  "#/modules/links/links-handlers": "#/modules/share-links/share-links-handlers",
  "#/modules/links/links-module": "#/modules/share-links/share-links-module",
  "#/modules/links/links-queries": "#/modules/share-links/share-links-queries",
  "#/modules/links/links-routes": "#/modules/share-links/share-links-routes",
  "#/modules/mcp/worker/mcp-worker-entry": "#/modules/mcp/mcp-service",
  "#/modules/memberships/operations/handle-membership-invitation": "#/modules/memberships/operations/answer-invitation",
  "#/modules/oauth-server/worker/oauth-worker-entry": "#/modules/oauth-server/oauth-service",
  "#/modules/system/operations/create-invite": "#/modules/system/operations/invite-users",
  "#/permissions/product-placement": "#/permissions/product-home",
  "#/utils/rejection-utils": "#/utils/batch-refusals",
  "shared/config-builder/workers.app": "shared/config-builder/backend-services.app",
  "shared/permissions/action-helpers": "shared/permissions/action-records",
  "shared/service/worker-env": "shared/service/service-env",
  "shared/service/worker-lifecycle": "shared/service/service-lifecycle",
  "shared/telemetry/scrub-url": "shared/telemetry/redact-url",
  "shared/testing/surfaces": "shared/testing/arrangements",
};

/** Old base name of a moved file to new, for prose that names it with `.ts`; generic names stay out. */
const NAMED: Record<string, string> = {
  "lens-seam": "body-lenses",
  "tenant-context": "tenant-transaction",
  "cdc-websocket": "cdc-socket",
  "device-info": "request-device",
  "health-helpers": "health-grades",
  "jobs-worker": "jobs-service",
  "service-guard": "machine-guard",
  "is-no-bot": "require-no-bot",
  "mock-paginated": "mock-list-page",
  "attachment-placement.app": "attachment-seed-homes.app",
  "release-replaced-images": "delete-replaced-images",
  "enroll-device": "record-device",
  "notify-sign-in": "send-sign-in-mails",
  "get-token-data": "get-redeemed-link",
  "handle-magic-link": "sign-in-with-magic-link",
  "transform-user-data": "provider-profile",
  "handle-oauth-callback": "run-oauth-callback",
  "handle-oauth-initiation": "redirect-to-provider",
  "handle-oauth-verification": "oauth-verification-url",
  "spend-connect-pin": "spend-connect-token",
  "provision-sso-user": "create-sso-account",
  "require-lti-connection-room": "require-lti-connection-quota",
  "dispatch-to-stream": "send-to-stream",
  "link-preview-page": "share-link-page",
  "links-handlers": "share-links-handlers",
  "links-module": "share-links-module",
  "links-queries": "share-links-queries",
  "links-routes": "share-links-routes",
  "mcp-worker-entry": "mcp-service",
  "handle-membership-invitation": "answer-invitation",
  "oauth-worker-entry": "oauth-service",
  "create-invite": "invite-users",
  "product-placement": "product-home",
  "rejection-utils": "batch-refusals",
  "workers.app": "backend-services.app",
  "action-helpers": "action-records",
  "worker-env": "service-env",
  "worker-lifecycle": "service-lifecycle",
  "scrub-url": "redact-url",
  surfaces: "arrangements",
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = new RegExp(`(?<![\\w$])(${Object.keys(IDENTIFIERS).map(escape).join('|')})(?![\\w$])`, 'g');
const specifiers = new RegExp(`(['"\`])(${Object.keys(SPECIFIERS).map(escape).join('|')})((?:\\.tsx?)?)\\1`, 'g');
const named = new RegExp(`(?<![\\w-])(${Object.keys(NAMED).map(escape).join('|')})((?:\\.test)?\\.tsx?)\\b`, 'g');
const moduleScope = /\bscope: \[('(?:frontend|backend)'(?:, '(?:frontend|backend)')?)\]/g;

/** The text with every rename applied, and how often each old name was found. */
function rename(text: string): { text: string; found: Map<string, number> } {
  const found = new Map<string, number>();
  const count = (name: string) => found.set(name, (found.get(name) ?? 0) + 1);
  const next = text
    .replace(names, (old) => {
      count(old);
      return IDENTIFIERS[old];
    })
    .replace(specifiers, (_, quote: string, old: string, tail: string) => {
      count(old);
      return `${quote}${SPECIFIERS[old]}${tail}${quote}`;
    })
    .replace(named, (_, old: string, tail: string) => {
      count(`${old}.ts`);
      return `${NAMED[old]}${tail}`;
    })
    .replace(moduleScope, (_, list: string) => {
      count('scope: [...]');
      return `packages: [${list}]`;
    });
  return { text: next, found };
}

function* filesUnder(path: string): Generator<string> {
  if (statSync(path).isFile()) {
    yield path;
    return;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* filesUnder(join(path, entry.name));
    } else if (SCANNED.has(extname(entry.name))) {
      yield join(path, entry.name);
    }
  }
}

const [mode = 'inventory', ...roots] = process.argv.slice(2);
if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: docs-vocabulary.ts <inventory|rewrite> <roots…>');
  process.exit(1);
}

let changed = 0;
for (const root of roots.filter(existsSync)) {
  for (const file of filesUnder(root)) {
    const before = readFileSync(file, 'utf8');
    const { text, found } = rename(before);
    if (text === before) continue;
    changed++;
    console.info(`${file}: ${[...found].map(([name, times]) => `${name} x${times}`).join(', ')}`);
    if (mode === 'rewrite') writeFileSync(file, text);
  }
}
console.info(`${mode === 'rewrite' ? 'Rewrote' : 'Would rewrite'} ${changed} file(s).`);
