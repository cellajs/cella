/**
 * Codemod: the template's services, files and functions take the words their docs pages define.
 *
 * `rewrite` renames every whole-word use of an old identifier (`IDENTIFIERS`) in a .ts, .tsx, .mts, .md, .mdx or
 * .jsonc file under the roots, comments and `vi.mock` factories included. It re-points an import specifier of a moved
 * file (`SPECIFIERS`: `#/…` for the backend, `shared/…` for shared) and a moved file named in prose with its `.ts`
 * extension (`NAMED`). It renames a module manifest's `scope: [...]` to `packages: [...]` and its `owner` to
 * `maintainer`. `inventory` lists the same without writing. A second run changes nothing.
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
  activityAttrs: "activityAttributes",
  apiKeySafeColumns: "servedApiKeyColumns",
  ApiKeyType: "ApiKeyKind",
  applyBatchUnifiedDeltas: "applyFlushDeltas",
  AppWorker: "AppBackendService",
  appWorkerPaths: "appBackendServicePaths",
  appWorkers: "appBackendServices",
  AppWorkerService: "AppBackendServiceName",
  appWorkerServices: "appBackendServiceNames",
  assumeNoSurfaces: "assumeNoArrangements",
  AttachmentSeedPlacement: "AttachmentSeedHome",
  backendAuthUrl: "apiAuthUrl",
  backendSpanNames: "apiSpanNames",
  backendUrl: "apiUrl",
  BackendWorker: "BackendService",
  BatchUnifiedDeltaPlan: "FlushDeltaPlan",
  cdcAttrs: "cdcAttributes",
  cdcWebSocketServer: "cdcSocket",
  CdcWorkerHealth: "CdcHealthReport",
  CdcWorkerReport: "CdcReport",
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
  DerivedDocument: "DerivedDescription",
  deriveDocument: "deriveDescription",
  deviceInfo: "requestDevice",
  DeviceInfo: "RequestDevice",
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
  FederationClientOptions: "FederationClientOpts",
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
  GetPendingMagicLinkData: "GetHeldMagicLinkData",
  GetPendingMagicLinkError: "GetHeldMagicLinkError",
  GetPendingMagicLinkErrors: "GetHeldMagicLinkErrors",
  GetPendingMagicLinkResponse: "GetHeldMagicLinkResponse",
  GetPendingMagicLinkResponses: "GetHeldMagicLinkResponses",
  getPendingMfa: "getMfaChallenge",
  GetPendingMfaData: "GetMfaChallengeData",
  GetPendingMfaError: "GetMfaChallengeError",
  GetPendingMfaErrors: "GetMfaChallengeErrors",
  GetPendingMfaResponse: "GetMfaChallengeResponse",
  GetPendingMfaResponses: "GetMfaChallengeResponses",
  getSearchableTextFromBlock: "searchableTextFromBlock",
  getSearchableTextFromBlocks: "searchableTextFromBlocks",
  getSearchableTextFromUrl: "searchableTextFromUrl",
  getStepUpFacts: "findStepUpFacts",
  getTextFromBlock: "textFromBlock",
  getTokenData: "getRedeemedLink",
  GetTokenDataData: "GetRedeemedLinkData",
  GetTokenDataError: "GetRedeemedLinkError",
  GetTokenDataErrors: "GetRedeemedLinkErrors",
  getTokenDataOp: "getRedeemedLinkOp",
  GetTokenDataResponse: "GetRedeemedLinkResponse",
  GetTokenDataResponses: "GetRedeemedLinkResponses",
  gradeWorker: "gradeHealth",
  handleDataMessage: "collectMessage",
  handleLeave: "removeSocket",
  handleMagicLink: "signInWithMagicLink",
  handleMcp: "receiveMcpMessage",
  HandleMcpData: "ReceiveMcpMessageData",
  HandleMcpError: "ReceiveMcpMessageError",
  HandleMcpErrors: "ReceiveMcpMessageErrors",
  handleMcpMessage: "answerMcpMessage",
  HandleMcpResponse: "ReceiveMcpMessageResponse",
  HandleMcpResponses: "ReceiveMcpMessageResponses",
  handleMembershipInvitationOp: "answerInvitationOp",
  handleOAuthCallback: "runOAuthCallback",
  handleOAuthInitiation: "redirectToProvider",
  handleSsoCallback: "finishSso",
  HasFlagsConfig: "FeaturesConfig",
  hashRateLimitSubject: "hashRateLimitIdentifier",
  HealthPush: "HealthReport",
  initiateMfa: "startMfaChallenge",
  inUndeletedTenant: "undeletedTenantWhere",
  inviteBodySchema: "inviteUsersBodySchema",
  invokeToken: "openLinkToken",
  InvokeTokenData: "OpenLinkTokenData",
  InvokeTokenError: "OpenLinkTokenError",
  InvokeTokenErrors: "OpenLinkTokenErrors",
  InvokeTokenResponse: "OpenLinkTokenResponse",
  InvokeTokenResponses: "OpenLinkTokenResponses",
  isNoBot: "requireNoBot",
  liveSession: "liveSessionWhere",
  loadSigningJwks: "readSigningJwks",
  loadSubjectRows: "findSubjectRows",
  LtiInstallationGrants: "UpdateLtiInstallationInput",
  ltiTabClosure: "ltiTabRefusal",
  ltiTabClosures: "ltiTabRefusals",
  mapApiComponent: "gradeApi",
  mapCdcComponent: "gradeCdc",
  mapDatabaseComponent: "gradeDatabase",
  mapJobsComponent: "gradeJobs",
  mapProbeComponent: "gradeProbe",
  meAuthDataSchema: "meAuthSchema",
  membershipAsSeenBy: "membershipShownTo",
  MembershipEntity: "MembershipChannel",
  memberStatProductTypes: "memberCountProductTypes",
  memberStatReads: "memberCountReads",
  MemberStatReads: "MemberCountReads",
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
  ModuleScope: "ModulePackage",
  MutationPayload: "MutationRows",
  notifyNewSignIn: "sendNewSignInMail",
  notifySignIn: "sendSignInMails",
  OAuthCookiePayload: "RoundTrip",
  oauthCookiePayloadSchema: "roundTripSchema",
  OrgScopedEntityTable: "SeenProductTable",
  OrgSequenceGroup: "OrganizationSequenceGroup",
  ownActivityColumns: "perRowActivityColumns",
  OwnActivityColumns: "PerRowActivityColumns",
  ownDraftsAmong: "ownDraftsAmongWhere",
  paginationSchema: "listPageSchema",
  PasskeyVerifyKind: "PasskeyVerifyPurpose",
  pendingEvent: "pendingChange",
  PendingEvent: "PendingChange",
  PendingItem: "PendingEntry",
  pendingMagicLinkQueryOptions: "heldMagicLinkQueryOptions",
  pendingMfaQueryOptions: "mfaChallengeQueryOptions",
  PlacedRow: "RowWithHome",
  placementFieldsSchema: "homeFieldsSchema",
  PlacementHome: "HomeChannel",
  PlacementIssue: "HomeIssue",
  PlatformFetchOptions: "PlatformFetchOpts",
  previewLabeledShareLink: "openLabeledShareLink",
  PreviewLabeledShareLinkData: "OpenLabeledShareLinkData",
  PreviewLabeledShareLinkError: "OpenLabeledShareLinkError",
  PreviewLabeledShareLinkErrors: "OpenLabeledShareLinkErrors",
  PreviewLabeledShareLinkResponse: "OpenLabeledShareLinkResponse",
  PreviewLabeledShareLinkResponses: "OpenLabeledShareLinkResponses",
  previewShareLink: "openShareLink",
  PreviewShareLinkData: "OpenShareLinkData",
  PreviewShareLinkError: "OpenShareLinkError",
  PreviewShareLinkErrors: "OpenShareLinkErrors",
  PreviewShareLinkResponse: "OpenShareLinkResponse",
  PreviewShareLinkResponses: "OpenShareLinkResponses",
  probedWorkers: "probedServices",
  probeWorker: "probeService",
  processFlush: "recordAndHandOver",
  productLinkKeyPattern: "shareLabelPattern",
  provisionSsoUser: "createSsoAccount",
  pushHealth: "sendHealthReport",
  readBoundToken: "readCookieToken",
  ReadLtiMembersOptions: "ReadLtiMembersOpts",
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
  ResolvedPlacement: "ResolvedHome",
  resolvePlacement: "resolveRowHome",
  ResolvePlacementOptions: "ResolveRowHomeOptions",
  restoreBooksState: "readSyncState",
  rotateTenantMemberBindings: "bumpTenantBindingsVersions",
  runCdcWorker: "runCdcService",
  scrubText: "redactText",
  scrubUrl: "redactUrl",
  seedAttachmentPlacements: "seedAttachmentHomes",
  serveApi: "servePublic",
  ServiceAccountWithActivity: "ServiceAccountWithLastSeen",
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
  SurfaceArrangement: "SlotArrangement",
  systemInviteResponseSchema: "inviteUsersResponseSchema",
  systemPowerSql: "systemPowerWhere",
  tenantContext: "tenantWrite",
  tenantContextById: "tenantWriteById",
  tenantOfKind: "tenantKindWhere",
  TokenData: "RedeemedLink",
  tokenDataQueryOptions: "redeemedLinkQueryOptions",
  TokenRecord: "TokenModel",
  tokenWithDataSchema: "redeemedLinkSchema",
  TransformedUser: "ProviderProfile",
  transformGithubUserData: "transformGithubProfile",
  transformSocialUserData: "transformOidcClaims",
  updateLtiInstallationGrant: "updateLtiInstallation",
  UserWithActivity: "UserWithActorTimes",
  validateConfirmMfaToken: "readMfaChallenge",
  validatePlacement: "validateHomeIds",
  verifyCategoryToken: "isCategoryToken",
  vetAddress: "requirePublicHost",
  waitForBackend: "waitForApi",
  withSurface: "withArrangement",
  workerAwayPing: "cdcAwayPing",
  workerEnvBase: "serviceEnvBase",
  WorkerGrade: "HealthGrade",
  workerHealthStaleMs: "cdcReportStaleMs",
  xTool: "xMcpTool",
  XTool: "XMcpTool",
  YjsDocScope: "YjsDocRef",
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
  "shared/service/wait-for-backend": "shared/service/wait-for-api",
  "shared/service/worker-env": "shared/service/service-env",
  "shared/service/worker-lifecycle": "shared/service/service-lifecycle",
  "shared/telemetry/scrub-url": "shared/telemetry/redact-url",
  "shared/testing/surfaces": "shared/testing/arrangements",
};

/** Old base name of a moved file to new, for prose that names it with `.ts`; generic names stay out. */
const NAMED: Record<string, string> = {
  "action-helpers": "action-records",
  "attachment-placement.app": "attachment-seed-homes.app",
  "cdc-websocket": "cdc-socket",
  "create-invite": "invite-users",
  "device-info": "request-device",
  "dispatch-to-stream": "send-to-stream",
  "enroll-device": "record-device",
  "get-token-data": "get-redeemed-link",
  "handle-magic-link": "sign-in-with-magic-link",
  "handle-membership-invitation": "answer-invitation",
  "handle-oauth-callback": "run-oauth-callback",
  "handle-oauth-initiation": "redirect-to-provider",
  "handle-oauth-verification": "oauth-verification-url",
  "health-helpers": "health-grades",
  "is-no-bot": "require-no-bot",
  "jobs-worker": "jobs-service",
  "lens-seam": "body-lenses",
  "link-preview-page": "share-link-page",
  "links-handlers": "share-links-handlers",
  "links-module": "share-links-module",
  "links-queries": "share-links-queries",
  "links-routes": "share-links-routes",
  "mcp-worker-entry": "mcp-service",
  "mock-paginated": "mock-list-page",
  "notify-sign-in": "send-sign-in-mails",
  "oauth-worker-entry": "oauth-service",
  "product-placement": "product-home",
  "provision-sso-user": "create-sso-account",
  "rejection-utils": "batch-refusals",
  "release-replaced-images": "delete-replaced-images",
  "require-lti-connection-room": "require-lti-connection-quota",
  "scrub-url": "redact-url",
  "service-guard": "machine-guard",
  "spend-connect-pin": "spend-connect-token",
  surfaces: "arrangements",
  "tenant-context": "tenant-transaction",
  "transform-user-data": "provider-profile",
  "wait-for-backend": "wait-for-api",
  "worker-env": "service-env",
  "worker-lifecycle": "service-lifecycle",
  "workers.app": "backend-services.app",
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const names = new RegExp(`(?<![\\w$])(${Object.keys(IDENTIFIERS).map(escape).join('|')})(?![\\w$])`, 'g');
const specifiers = new RegExp(`(['"\`])(${Object.keys(SPECIFIERS).map(escape).join('|')})((?:\\.tsx?)?)\\1`, 'g');
const named = new RegExp(`(?<![\\w-])(${Object.keys(NAMED).map(escape).join('|')})((?:\\.test)?\\.tsx?)\\b`, 'g');
const moduleScope = /\bscope: \[('(?:frontend|backend)'(?:, '(?:frontend|backend)')?)\]/g;
const moduleMaintainer = /\bowner: '(cella|app)'/g;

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
    })
    .replace(moduleMaintainer, (_, who: string) => {
      count('owner: ...');
      return `maintainer: '${who}'`;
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
