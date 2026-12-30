// review:reviewed by:flipvanhaaren (2026-12-12, 6ff755b0)

import type {
  BaseAuthMethods,
  FederationConfig,
  MatrixConfig,
  NavigationConfig,
  ProductEmbedding,
  RequiredConfig,
  S3ConfigInput,
  ShareTargetConfig,
  SlotArrangement,
  SlotOf,
} from '../src/config-builder/types.ts';
import type { hierarchy } from './hierarchy-config.ts';
import { roles } from './hierarchy-config.ts';

export { hierarchy, roles } from './hierarchy-config.ts';

export const config = {
  /** Product entity types tracked for seen/unseen counts, grouped by parent channel. */
  seenTrackedProductTypes: ['attachment'] as const,

  /** Channels whose attachments table allows direct uploads (empty when attachments only come from host embeddings). */
  attachmentUploadTargets: ['organization'] as const satisfies readonly (typeof hierarchy.channelTypes)[number][],

  /** Product types with per-member counts in GET /members (`include=counts`); first entry is the "last posted" sort key. */
  memberCountProductTypes: ['attachment'] as const,

  /** Disabled product types whose routes return 404. */
  switchedOffProductTypes: [] as readonly (typeof hierarchy.productTypes)[number][],

  /** Product types numbered per home channel, mapped to their short-link letter (e.g. `/{code}/a7`). */
  numberedProducts: { attachment: 'a' } satisfies Partial<Record<(typeof hierarchy.productTypes)[number], string>>,

  entityActions: ['create', 'read', 'update', 'delete'] as const,

  /** Non-entity tenant- or system-owned resources recorded in the activity log. */
  resourceTypes: ['submission', 'membership', 'invitation', 'tenant', 'system_role', 'service_account', 'api_key', 'oauth_client'] as const,

  /** Embedded product ID arrays declared on host products; `lifecycle: 'owned'` lets retention delete unreferenced rows. */
  productEmbeddings: [] as readonly ProductEmbedding<(typeof hierarchy.productTypes)[number]>[],

  /** Channel hierarchy shown in the user menu; when `nestedType` is set, its table requires a `${entity}Id` foreign key. */
  menuStructure: [{ entityType: 'organization', nestedType: null } as const],

  navigation: { navBar: true, menu: 'all', pageTabs: {}, moreMenu: 'header', joinedState: 'button' } satisfies NavigationConfig<
    (typeof hierarchy.channelTypes)[number]
  > as NavigationConfig<(typeof hierarchy.channelTypes)[number]>,

  /** Per-slot placement order, hidden IDs and tabs in the More menu; channel links open the first page tab requiring no grant. */
  arrangements: {} as Partial<Record<SlotOf<(typeof hierarchy.channelTypes)[number]>, SlotArrangement>>,

  defaultRestrictions: {
    quotas: {
      user: 1000,
      attachment: 100,
      bundle: 50,
      serviceAccount: 20,
      apiKey: 100,
      // Below the 4 concurrent member imports in the jobs service to prevent one tenant saturating all slots.
      ltiConnection: 3,
    },
    rateLimits: { apiPointsPerHour: 1000, invitationEmailsPerDay: 250 },
    allowUnregisteredClients: false,
  },

  /** Max tenants per user via `batchCreateOrganizations` (`0` disables self-service; system admins are uncapped). */
  selfServiceTenantsPerUser: 10,

  /** Visibility, counting, and restriction rules per tenant kind (`live`, `test`, `demo`). */
  tenantKinds: {
    live: { listed: true, counted: true, invitations: true, shareLinks: true, operatorEmails: true },
    test: { listed: false, counted: false, invitations: true, shareLinks: true, operatorEmails: false },
    demo: {
      listed: false,
      counted: false,
      invitations: false,
      shareLinks: false,
      operatorEmails: false,
      restrictions: { quotas: { attachment: 1 } },
    },
  },

  /** Daily demo cap for `createDemo` while `has.demos` is enabled. */
  demo: { perDay: 500 },

  /** Retention periods in days (applied by retention jobs, infra backups, and shown on the privacy page). */
  retention: {
    activityDays: 90,
    deletedDays: 120,
    unusedDays: 30,
    demoTenantDays: 2,
    quietChannelDays: 365,
    archivedChannelDays: 730,
    quietOrganizationDays: 730,
    inactiveAccountDays: 730,
    inactiveLtiAccountDays: 730,
    signInRecordDays: 30,
    deviceDays: 400,
    submissionDays: 90,
    invitationDays: 120,
    declinedInvitationHoldDays: 30,
    bundleDaysAfterReady: 7,
    unfinishedDays: 1,
    backupDays: 7,
  },

  // System roles

  systemRoles: ['admin'] as const,

  // App identity

  name: 'Cella',
  slug: 'cella',
  domain: 'cellajs.com',
  description: 'A TypeScript template to build collaborative web apps with sync engine. MIT licensed.',
  keywords:
    'starter kit, fullstack, monorepo, typescript, hono, honojs, drizzle, baseui, react, postgres, pwa, offline, instant updates, realtime data, sync engine',

  // Origin & services

  /** Single public origin; service URLs derive from this origin and their paths in `services`. */
  origin: 'https://www.cellajs.com',

  /** Local stack slot (0-9): offsets frontend port by N and other service/DB ports by 10*N. */
  devAppIndex: 0,

  /** Services and base ports (at `devAppIndex: 0`); `path` is fixed across all modes. */
  services: {
    frontend: { enabled: true, port: 3000 },
    // `internalPort` is dialed by CDC and Yjs; keep 4005 unused because devAppIndex 4 shifts it to fetch-rejected 4045.
    backend: { enabled: true, port: 4000, internalPort: 4009, path: '/api' },
    cdc: { enabled: true, port: 4001 },
    yjs: { enabled: true, port: 4002, path: '/yjs' },
    mcp: { enabled: false, port: 4003, path: '/mcp' },
    // Mounted under `/oauth` on the same origin to share the session cookie with its consent screen.
    oauth: { enabled: false, port: 4004, path: '/oauth' },
    // Cron and queue supervisor; disabling turns off all background sweeps and queues.
    jobs: { enabled: true, port: 4006 },
  },

  // Folds all enabled services into the API process for single-VM deployments (CDC and jobs wait for the old VM to exit).
  singleVM: false,

  /** Trusted proxy count in front of the API for reading client IP from `X-Forwarded-For` (`0` uses socket peer). */
  trustedProxyHops: 0,

  aboutUrl: '/about',
  statusUrl: '',
  productionUrl: 'https://www.cellajs.com',
  repositoryUrl: 'https://github.com/cellajs/cella',

  defaultRedirectPath: '/home',

  // Email

  senderEmail: 'notifications@shareworks.nl',
  supportEmail: 'info@cellajs.com',
  securityEmail: 'security@cellajs.com',

  // Features

  has: {
    pwa: true,
    push: false,
    commentEmails: false,
    selfRegistration: false,
    waitlist: false,
    uploads: true,
    chatSupport: false,
    demos: false,
    ltiPlatform: false,
    publicCounts: false,
    userProfiles: true,
    linkCards: true,
  },

  shareTarget: undefined as ShareTargetConfig | undefined,
  matrix: undefined as MatrixConfig | undefined,

  // `apiVersion` versions the envelope; `cookieVersion` invalidates sessions; `clientCacheVersion` busts cached rows while preserving queued mutations.

  apiVersion: 'v1',
  cookieVersion: 'v3',
  clientCacheVersion: 100,

  // Authentication

  // Widened to `readonly BaseAuthMethods[]` for mode overrides (e.g. adding `lti` in development).
  enabledAuthMethods: ['passkey', 'totp', 'magic', 'sso'] satisfies readonly BaseAuthMethods[] as readonly BaseAuthMethods[],
  /** LTI platform origins allowed in `frame-ancestors` for `/embed/` pages when `lti` is enabled. */
  ltiFrameAncestors: [] as string[],
  /** Roles an LTI member import adds before the person opens the app; anyone else gets an account at their first launch. */
  ltiImportedRoles: roles.all as readonly (typeof roles.all)[number][],
  /** Roles whose name the app stores when an LTI platform releases it; anyone else is called "Anonymous". */
  ltiNamedRoles: roles.all as readonly (typeof roles.all)[number][],
  /** Identity federations for `sso`; active when `SSO_<KEY>_CLIENT_ID` and `SSO_<KEY>_CLIENT_SECRET` are set. */
  federations: {
    surfconext: {
      name: 'SURFconext',
      logoUrl: '/static/auth/surfconext-logo.svg',
      issuer: 'https://connect.surfconext.nl',
      idpMetadataUrl: 'https://metadata.surfconext.nl/idps-metadata.xml',
      sandbox: { issuer: 'https://connect.test.surfconext.nl', idpMetadataUrl: 'https://metadata.test.surfconext.nl/idps-metadata.xml' },
      scopes: ['openid'],
      clientAuthMethod: 'client_secret_basic',
      tenantClaim: 'schac_home_organization',
      snapshotClaims: ['eduperson_affiliation', 'eduperson_scoped_affiliation'],
      addressAuthority: true,
      mfaAcr: ['https://refeds.org/profile/mfa'],
    },
  } satisfies Record<string, FederationConfig>,

  /** Max concurrent regular and MFA sessions per user; oldest sessions beyond the cap are revoked (`session_cap`). */
  maxSessionsPerUser: 10,
  /** Max concurrent embedded LTI sessions per user, counted separately from regular sessions. */
  maxEmbeddedSessionsPerUser: 50,
  /** Max known devices retained per user before the nightly retention job prunes the oldest. */
  maxDevicesPerUser: 50,
  /** Max open streams in one API process; one tenant holds at most three quarters of them, anonymous and memberless users a tenth. */
  maxStreamsPerProcess: 5000,
  /** WAL the replication slot may hold unread, at most a fifth of the database volume: the slot keeps it on disk. Past it CDC drops the slot at its next start and does a full reset. */
  maxReplicationLagBytes: 2 * 1024 ** 3,

  // RFC 6238 §5.2: +/-1 step tolerance; keep 30s and 6 digits for Google Authenticator compatibility.
  totp: { intervalInSeconds: 30, gracePeriodInSeconds: 30, digits: 6 },

  // API configuration

  apiDescription: '⚠️ ATTENTION: PRERELEASE! This API is organized into modules based on logical domains.',

  // Page and body sizes

  pageSizes: {
    default: 40,
    users: 100,
    members: 40,
    organizations: 40,
    submissions: 40,
    attachments: 40,
    invitations: 20,
  },

  maxBodyBytes: 1 * 1024 * 1024,

  // Storage & uploads (S3)

  s3: { region: 'nl-ams', host: 's3.nl-ams.scw.cloud' } satisfies S3ConfigInput as S3ConfigInput,

  uploadTemplateIds: ['thumbnail', 'banner', 'attachment', 'newsletter'] as const,

  /** Media asset CDN origin; defaults to `s3.publicCDNUrl` when empty. */
  mediaAssetOrigin: '',

  uploads: {
    maxFileBytes: 10 * 1024 * 1024,
    maxFilesPerUpload: 20,
    imageTypes: ['image/*'],
    attachmentTypes: ['*/*'],
  },

  localBlobStorage: {
    enabled: true,
    maxFileBytes: 10 * 1024 * 1024,
    maxTotalBytes: 1024 * 1024 * 1024,
    allowedContentTypes: [] as string[],
    excludedContentTypes: ['video/*'],
    downloadConcurrency: 2,
    downloadRetryAttempts: 3,
    uploadRetryAttempts: 3,
    uploadRetryDelays: [60000, 300000, 900000],
  },

  // Third-party services

  gleapToken: '1ZoAxCRA83h5pj7qtRSvuz7rNNN9iXDd',

  mapStyleUrls: { light: 'https://tiles.openfreemap.org/styles/positron', dark: 'https://tiles.openfreemap.org/styles/dark' },
  mapZoom: 3,

  monitoring: { dsn: '', otlpEndpoint: '' },

  pushServiceHosts: ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', '*.notify.windows.com'],

  // Theming & UI

  theme: {
    navigation: { sidebarTextLabels: false },
    strokeWidth: 1.75,
    screenSizes: { xs: '420px', sm: '640px', md: '768px', lg: '1024px', xl: '1280px', '2xl': '1400px' },
    pageHeader: 'cover',
  },
  placeholderColors: [
    'bg-blue-300',
    'bg-lime-300',
    'bg-orange-300',
    'bg-yellow-300',
    'bg-green-300',
    'bg-teal-300',
    'bg-indigo-300',
    'bg-purple-300',
    'bg-pink-300',
    'bg-red-300',
  ],

  // Localization

  defaultLanguageCode: 'en' as const,
  languageCodes: ['en'] as const,
  commonRegionCodes: ['FR', 'DE', 'NL', 'UA', 'US', 'GB'],
  /** Date precision in tables and tiles: `'day'` shows time on hover, `'minute'` shows time inline. */
  listDatePrecision: 'day' as const,

  // Company details

  company: {
    name: 'Shareworks Solutions BV',
    companyUrl: 'https://www.shareworks.nl',
    email: 'info@shareworks.nl',
    phone: '+31 10 261 3226',
    address: {
      streetAddress: 'Schiekade 105',
      postalCode: '3033 BH',
      city: 'Rotterdam',
      regionCode: 'NL',
      directionsUrl: 'https://goo.gl/maps/SQlrh',
      coordinates: { lat: 51.92760809717153, lng: 4.47421039909924 },
    },
    registration: 'Chamber of Commerce (KvK): 578 25 920',
    scheduleCallUrl: 'https://cal.com/flip-van-haaren',
    socialUrl: 'https://bsky.app/profile/flipvh.bsky.social',
    chatUrl: 'https://matrix.to/#/!fvwljIbZIqzhNvjKvk:matrix.org',
  },

  // User defaults

  defaultUserFlags: {},

  // Organization defaults

  defaultOrganizationFlags: {},

  defaultSetupConfig: {},
} satisfies RequiredConfig;
