// review:reviewed by:flipvanhaaren (2026-12-12, 12d866e6)

/** Widens the `true` and `false` the default config's `satisfies` keeps, for a mode file to override. */
export type WidenBooleans<T> = T extends boolean ? boolean : T extends object ? { [K in keyof T]: WidenBooleans<T[K]> } : T;

/** What a mode file may override. */
export type DeepPartial<T> = T extends object
  ? {
      [P in keyof T]?: DeepPartial<T[P]>;
    }
  : WidenBooleans<T>;

export type ConfigMode = 'development' | 'tunnel' | 'staging' | 'production' | 'test';
export type BaseAuthMethods = 'passkey' | 'totp' | 'magic' | 'sso' | 'lti';

/** An `sso` identity federation; its key is the sign-in method, provider slug and env prefix `SSO_<KEY>_`. */
export interface FederationConfig {
  /** Shown on sign-in buttons and in session lists. */
  name: string;
  /** Path of the federation's own logo in the frontend's public folder, shown unaltered. */
  logoUrl?: string;
  /** OIDC issuer; endpoints come from its discovery document. */
  issuer: string;
  /** SAML metadata feed of the federation's institutions. */
  idpMetadataUrl?: string;
  /** Used in every mode but production. */
  sandbox?: { issuer: string; idpMetadataUrl?: string };
  scopes: readonly string[];
  clientAuthMethod: 'client_secret_basic' | 'client_secret_post';
  /** Claim identifying the institution; an SSO connection accepts a list of its values. */
  tenantClaim: string;
  /** Claims copied to the identity row, never read for authorization. */
  snapshotClaims: readonly string[];
  /** Institutions run their domains' mailboxes: a sign-in proves an address on its institution's domains. */
  addressAuthority: boolean;
  /** `acr` values that assert MFA, which start a sign-in stepped up; none when unset. */
  mfaAcr?: readonly string[];
}

/** app-config derives the optional fields from the slug. */
export interface S3ConfigInput {
  region: string;
  host: string;
  publicBucketName?: string;
  privateBucketName?: string;
  publicCDNUrl?: string;
  privateCDNUrl?: string;
}

export type S3Config = Required<S3ConfigInput>;

export interface PageSizesConfig {
  default: number;
  [key: string]: number;
}

export interface FeaturesConfig {
  pwa: boolean;
  /** Web Push notifications; sending also needs the `VAPID_*` env values. */
  push: boolean;
  /** Comment and reply emails, for users who turn them on in their account settings. */
  commentEmails: boolean;
  selfRegistration: boolean;
  waitlist: boolean;
  uploads: boolean;
  chatSupport: boolean;
  /** Visitors may take a throwaway demo account (`createDemo`) in a `demo` tenant. */
  demos: boolean;
  /** Organization admins install LTI tools by Dynamic Registration; needs `services.oauth`. */
  ltiPlatform: boolean;
  /** Anyone may read the user and channel counts (`getPublicCounts`). */
  publicCounts: boolean;
  /** User profile sheets; when off, people show by name and avatar and `getUser` returns 404. */
  userProfiles: boolean;
  /** Web pages added through upload dialogs become link attachments, whose video players may load in a frame (`frame-src https:`); when off, `resolveLinkCard` returns 404. */
  linkCards: boolean;
}

/** `live` for customers, `test` for staff and automated runs, `demo` for a visitor's throwaway. */
export const tenantKindValues = ['live', 'test', 'demo'] as const;
export type TenantKind = (typeof tenantKindValues)[number];

/** A tenant cap; `0` allows none. */
export type RestrictionCap = number | 'unlimited';

/** What a tenant kind takes part in; `Q` is the quota keys. */
export interface TenantKindConfig<Q extends string = string> {
  /** Shown in admin tenant and organization lists when no kind filter is specified. */
  listed: boolean;
  /** Its channels, members and active days count; a member counts by one membership in a counted kind. */
  counted: boolean;
  /** May invite, which emails third parties. */
  invitations: boolean;
  /** May share publicly: a shared product row opens to whoever holds its link, with its link preview. */
  shareLinks: boolean;
  /** Operator receives emails on tenant creation and removal. */
  operatorEmails: boolean;
  /** Laid over `defaultRestrictions` at a tenant's creation. */
  restrictions?: {
    quotas?: Partial<Record<Q, RestrictionCap>>;
    rateLimits?: Partial<{ apiPointsPerHour: RestrictionCap; invitationEmailsPerDay: RestrictionCap }>;
  };
}

/** A visitor's demo (`has.demos`). */
export interface DemoConfig {
  /** Demos per day across all visitors; past it `createDemo` returns 503. */
  perDay: number;
}

/** The template's services; any other `services` entry is an app's own (`AppBackendServiceConfig`). */
export const templateServices = ['frontend', 'backend', 'cdc', 'yjs', 'mcp', 'oauth', 'jobs'] as const;

/** The template's services the origin serves under a path. */
type RoutedTemplateService = 'backend' | 'yjs' | 'mcp' | 'oauth';

/** A service; `port` is app number 0's, which `devAppIndex` offsets. */
export interface AppServiceConfig {
  enabled: boolean;
  port: number;
  /** A listener only the private network reaches; CDC and the Yjs relay dial the API's. */
  internalPort?: number;
  /** Its path under the origin, the same in every mode; unset when it serves only a health check. */
  path?: `/${string}`;
}

/** An app-owned service, run when `SERVICE` matches its key; mode files set `enabled` only. */
export interface AppBackendServiceConfig extends AppServiceConfig {
  /** Service-bound secrets it reads; `Uppercase` keeps each name literal for env-service-secrets.ts. */
  reads?: readonly Uppercase<string>[];
}

/** Template services take only the base fields, a routed one with its `path`. */
export interface ServicesConfig
  extends Record<Exclude<(typeof templateServices)[number], RoutedTemplateService>, AppServiceConfig>,
    Record<RoutedTemplateService, AppServiceConfig & { path: `/${string}` }> {
  [name: string]: AppBackendServiceConfig;
}

export interface TotpConfig {
  intervalInSeconds: number;
  gracePeriodInSeconds: number;
  digits: number;
}

/** Type lists take Uppy `allowedFileTypes` entries and narrow only the picker: signed params enforce size and count. */
export interface UploadsConfig {
  maxFileBytes: number;
  maxFilesPerUpload: number;
  /** Avatars, channel images and the editor's image block. */
  imageTypes: string[];
  /** Attachments and the editor's file block. */
  attachmentTypes: string[];
}

/** Attachments a device keeps in IndexedDB for offline use, and their transfers. */
export interface LocalBlobStorageConfig {
  enabled: boolean;
  /** A larger file keeps only its previews. */
  maxFileBytes: number;
  /** Per device across organizations: the largest offline tier's budget. */
  maxTotalBytes: number;
  /** Content-type patterns (`image/*`) a kept file matches, empty for any; previews are always kept. */
  allowedContentTypes: string[];
  /** Content-type patterns never kept offline, previews aside. */
  excludedContentTypes: string[];
  downloadConcurrency: number;
  downloadRetryAttempts: number;
  uploadRetryAttempts: number;
  uploadRetryDelays: readonly number[];
}

/** Retention periods in days across all tenants; each rule defines its starting timestamp. */
export interface RetentionConfig {
  /** Activity history, notifications and seen marks. */
  activityDays: number;
  /** Restorable window for deleted product rows and tenants; must exceed 30 days (longer offline gaps trigger a full reset). */
  deletedDays: number;
  /** Grace window (at least 1 day) for unreferenced owned embeddings, orphaned uploads, and unused LTI accounts. */
  unusedDays: number;
  /** Demo tenant lifetime from creation. */
  demoTenantDays: number;
  /** Inactivity period before a child channel is archived; unarchiving or tenant restoration resets the clock. */
  quietChannelDays: number;
  /** Archived child channel lifetime before permanent deletion; unarchiving cancels deletion. */
  archivedChannelDays: number;
  /** Inactivity period before an organization is soft-deleted (then held for `deletedDays`). */
  quietOrganizationDays: number;
  /** Inactivity period before an account with no memberships, invitations, or system roles is deleted. */
  inactiveAccountDays: number;
  /** Inactivity period before an account that opens the app only through LTI is deleted, unless a role of it administers a channel. */
  inactiveLtiAccountDays: number;
  /** Retention after end or use for sessions, tokens, API keys, and OAuth records; unexpired API keys stay. */
  signInRecordDays: number;
  /** Known devices and push subscriptions, counted from last sign-in. */
  deviceDays: number;
  /** Contact messages, waitlist entries and info requests. */
  submissionDays: number;
  /** Pending invitation lifetime from creation, release, or resend; held draft invitations are deleted with their channel. */
  invitationDays: number;
  /** Cooldown before a declined address may be invited again. */
  declinedInvitationHoldDays: number;
  /** Export bundle and zip lifetime after becoming ready. */
  bundleDaysAfterReady: number;
  /** Lifetime for incomplete work: pending LTI registrations and stalled or failed exports. */
  unfinishedDays: number;
  /** Disaster-recovery backup retention enforced by infra. */
  backupDays: number;
}

/** Nav bar widths are `--container-*` variables in tailwind.css. */
export interface ThemeNavigationConfig {
  /** Labels beside the wide nav bar's icons. */
  sidebarTextLabels: boolean;
}

/** Email colors as `#rrggbb`: email clients read neither CSS variables nor oklch. */
export interface ThemeEmailConfig {
  /** Behind the panel, and the tile baked into the email logo. */
  page: string;
  panel: string;
  text: string;
  /** Fine print, such as the footer. */
  muted: string;
  link: string;
  button: string;
  /** The button's 2px border, which keeps its shape visible where a client darkens the panel. */
  buttonEdge: string;
  buttonLabel: string;
  /** The panel's edge and its divider. */
  border: string;
}

/** A web app manifest icon `pnpm cella brand` writes. */
export interface ManifestIcon {
  src: string;
  /** `<width>x<height>` in pixels. */
  sizes: string;
  type: string;
  purpose?: 'any' | 'maskable' | 'monochrome';
}

/** `pnpm cella brand` output, which the config builder reads into the theme and `asciiArt`. */
export interface BrandOutput {
  /** The logo's ink per mode (`--logo-ink`). */
  logoInk: { light: string; dark: string };
  /** Behind the app icons, and the manifest's background color. */
  appIconGround: string;
  /** Mark-to-name space, as a share of the mark's height. */
  lockupGap: number;
  mail: ThemeEmailConfig;
  /** `--brand` colors a user picks from, by name. */
  themes: Readonly<Record<string, string>>;
  /** Boot banner of the browser console and API log, one string per line. */
  asciiArt: readonly string[];
  manifestIcons: readonly ManifestIcon[];
}

export interface ThemeConfig {
  navigation: ThemeNavigationConfig;
  strokeWidth: number;
  screenSizes: Record<string, string>;
  /** Channel and user page headers: a `cover` band or a `line` of controls; `cover` when unset. */
  pageHeader?: 'cover' | 'line';
}

export interface CompanyAddress {
  streetAddress: string;
  postalCode: string;
  city: string;
  /** ISO 3166-1 alpha-2 country code (AEP-143), shown by name in the reader's language. */
  regionCode: string;
  /** Link behind "Get directions" and the address on the contact page. */
  directionsUrl?: string;
  /** Company pin on the contact map; unset, no map. */
  coordinates?: { lat: number; lng: number };
}

/** Organization behind the app. */
export interface CompanyConfig {
  /** Legal name, `{{company}}` in translations. */
  name: string;
  /** The company's own website, linked from its name in the marketing footer; unset, the name is plain text. */
  companyUrl?: string;
  /** Shown on the contact page; receives submissions and tenant removal reports. */
  email: string;
  phone?: string;
  address?: CompanyAddress;
  /** One line, such as "Chamber of Commerce (KvK): 578 25 920". */
  registration?: string;
  vatNumber?: string;
  scheduleCallUrl?: string;
  socialUrl?: string;
  /** A chat room link, such as a matrix.to address. */
  chatUrl?: string;
}

/** A product embedded as an id array in a host. */
export interface ProductEmbedding<P extends string = string> {
  readonly embeddedProductType: P;
  readonly hostProductType: P;
  /** The host's id array column. */
  readonly hostColumn: string;
  /** `owned`: retention deletes unreferenced rows; the default `shared` only strips dead ids from hosts. */
  readonly lifecycle?: 'shared' | 'owned';
}

/** A menu section of `entityType` rows, each with its `nestedType` rows. */
export interface MenuStructureItem<C extends string = string, S extends string = C> {
  entityType: C;
  nestedType: S | null;
  /** Membership field referencing the parent row; defaults to the `entityType` id column. */
  parentIdField?: string;
}

const singletonSlots = [
  'account.settings',
  'account.preferences',
  'home.sections',
  'user.profile',
  'system.tabs',
  'app.alerts',
  'public.alerts',
] as const;

export type SingletonSlot = (typeof singletonSlots)[number];

/** A channel's slots, the only ones its row stores an arrangement for. */
export type ChannelSlotOf<C extends string> = `${C}.settings` | `${C}.tabs`;

/** A channel page's More menu: the app arranges it, a channel row stores nothing for it. */
export type MoreSlotOf<C extends string> = `${C}.more`;

/** Every slot of an app whose channel types are `C`. */
export type SlotOf<C extends string> = ChannelSlotOf<C> | MoreSlotOf<C> | SingletonSlot;

/** Per-slot arrangement by placement id; unknown ids are ignored. */
export interface SlotArrangement {
  /** Shown first, in this order; remaining placements follow their declared `order`. */
  readonly order?: readonly string[];
  /** Hidden from the slot, including `locked` placements. */
  readonly hidden?: readonly string[];
  /** In a `<channel>.tabs` slot: tabs the More menu shows in place of the tab bar; a channel's stored list replaces it. */
  readonly more?: readonly string[];
}

/** How the app navigates; `C` is its channel types. */
export interface NavigationConfig<C extends string = string> {
  /** `false`: the menu stays open on desktop and a floating button opens it on phones. */
  navBar: boolean;
  /** One menu of all sections, or one organization's at a time. */
  menu: 'all' | 'perOrganization';
  /** Channel types whose page tabs move from the page header into the menu. */
  pageTabs: Partial<Record<C, 'menu'>>;
  /** Where a channel page's More button sits: the end of the page header or the end of the tab bar. */
  moreMenu: 'header' | 'tabs';
  /** Where a channel page shows the viewer's role and Leave: the Joined button in the header or rows in the More menu. */
  joinedState: 'button' | 'moreMenu';
  /** Nav bar items in order; defaults to `base` (excluding home) then `footer`. Omitted items without hotkeys in `app-nav.tsx` are unreachable. */
  items?: readonly ('home' | 'organizations' | 'menu' | 'search' | 'notifications' | 'account')[];
}

/** The PWA's Web Share Target, posted as multipart form data. */
export interface ShareTargetConfig {
  action: string;
  params: { title?: string; text?: string; url?: string; files?: { name: string; accept: string[] }[] };
}

/** The deployment's Matrix bot and the room it posts system messages into. */
export interface MatrixConfig {
  /** Client-server API base URL, such as `https://matrix-client.matrix.org`. */
  homeserverUrl: string;
  /** The room id (`!…:server`) of an unencrypted room the bot is invited to. */
  systemRoomId: string;
}

/** The config an app must satisfy; its `satisfies` keeps the literal types the config declares. */
export interface RequiredConfig {
  seenTrackedProductTypes: readonly string[];
  entityActions: readonly string[];
  resourceTypes: readonly string[];
  productEmbeddings: readonly ProductEmbedding[];
  menuStructure: readonly MenuStructureItem[];
  navigation: NavigationConfig;
  arrangements: Partial<Record<SlotOf<string>, SlotArrangement>>;
  attachmentUploadTargets: readonly string[];
  memberCountProductTypes: readonly string[];
  /** Disabled product types: routes specifying one in `xEnabledBy` return 404. */
  switchedOffProductTypes: readonly string[];
  /** Product types numbered per home channel, with their short link letter: `/{code}/a7`. */
  numberedProducts: { readonly [productType: string]: string | undefined };
  defaultRestrictions: {
    /** Hard caps per tenant. */
    quotas: Record<string, RestrictionCap>;
    /** Points per actor, emails per tenant (resends too); `unlimited` points means the global ceiling. */
    rateLimits: { apiPointsPerHour: RestrictionCap; invitationEmailsPerDay: RestrictionCap };
    /** Members may consent to an unregistered OAuth client by its Client ID Metadata Document. */
    allowUnregisteredClients: boolean;
  };
  selfServiceTenantsPerUser: number;
  tenantKinds: Record<TenantKind, TenantKindConfig>;
  demo: DemoConfig;
  retention: RetentionConfig;

  systemRoles: readonly string[];

  languageCodes: readonly string[];

  uploadTemplateIds: readonly string[];

  name: string;
  slug: string;
  domain: string;
  description: string;
  keywords: string;

  /** Scheme and host; every service URL is a path under it (`servicePaths`). */
  origin: string;
  devAppIndex: number;
  services: ServicesConfig;
  singleVM: boolean;
  trustedProxyHops: number;
  aboutUrl: string;
  statusUrl: string;
  productionUrl: string;
  /** Public GitHub repository; docs link files under its `/blob/main/`. */
  repositoryUrl?: string;
  defaultRedirectPath: string;

  supportEmail: string;
  senderEmail: string;
  securityEmail: string;

  has: FeaturesConfig;
  /** Unset, the app takes no shares. */
  shareTarget?: ShareTargetConfig;
  /** Unset, system messages go out by email. */
  matrix?: MatrixConfig;

  enabledAuthMethods: readonly BaseAuthMethods[];
  ltiFrameAncestors: string[];
  /** Roles an LTI member import adds before the person opens the app; a person of another role gets an account at their first launch. */
  ltiImportedRoles: readonly string[];
  /** Roles whose name the app stores when an LTI platform releases it; a person of another role is called `c:anonymous`. With none, the app asks platforms for no name. */
  ltiNamedRoles: readonly string[];
  /** Asks LTI platforms for each person's email and stores it. */
  ltiAsksEmail?: true;
  federations: Record<string, FederationConfig>;
  totp: TotpConfig;
  maxSessionsPerUser: number;
  maxEmbeddedSessionsPerUser: number;
  maxDevicesPerUser: number;
  maxStreamsPerProcess: number;
  maxReplicationLagBytes: number;

  apiVersion: string;
  cookieVersion: string;
  clientCacheVersion: number;

  apiDescription: string;

  pageSizes: PageSizesConfig;
  /** The largest request body the API reads. */
  maxBodyBytes: number;

  s3: S3ConfigInput;
  /** Media asset CDN origin; the public bucket's CDN URL by default. */
  mediaAssetOrigin: string;
  uploads: UploadsConfig;
  localBlobStorage: LocalBlobStorageConfig;

  gleapToken: string;
  mapStyleUrls: { light: string; dark: string };
  /** MapLibre zoom of the contact map: 3 shows Europe, 14 a few streets. */
  mapZoom: number;
  /** Telemetry endpoints, empty for none. */
  monitoring: {
    /** Browser Sentry DSN; local pages report only with `VITE_MONITORING=true` and portless `localhost` adopts the app origin. */
    dsn: string;
    /** OTLP/HTTP base URL authenticated by `OTEL_EXPORTER_OTLP_HEADERS`; overridden by `OTEL_EXPORTER_OTLP_ENDPOINT`. */
    otlpEndpoint: string;
  };
  /** Allowed hosts for Web Push subscription endpoints (`*.` matches any subdomain). */
  pushServiceHosts: readonly string[];

  theme: ThemeConfig;
  /** Background classes for an avatar or cover without an image, picked per id. */
  placeholderColors: readonly string[];

  defaultLanguageCode: string;
  /** ISO 3166-1 alpha-2 codes a country field suggests after the device timezone's. */
  commonRegionCodes: readonly string[];
  listDatePrecision: 'day' | 'minute';

  company: CompanyConfig;

  /** Defaults of `user.userFlags`, which the user sets; they gate no entitlement. */
  defaultUserFlags: Record<string, boolean>;

  /** Defaults of `organizationFlags`, which organization editors set: an entitlement goes in tenant `restrictions`. */
  defaultOrganizationFlags: Record<string, boolean>;

  /** Defaults under each organization's `setupConfig`, which organization editors set; it gates no entitlement. */
  defaultSetupConfig: Record<string, unknown>;
}
