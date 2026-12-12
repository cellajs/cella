// review:flipvanhaaren status:reviewed (2026-12-12, 12d866e6)

/** Widens the `true` and `false` the default config's `satisfies` keeps, for a mode file to override. */
export type WidenBooleans<T> = T extends boolean ? boolean : T extends object ? { [K in keyof T]: WidenBooleans<T[K]> } : T;

/** What a mode file may override. */
export type DeepPartial<T> = T extends object
  ? {
      [P in keyof T]?: DeepPartial<T[P]>;
    }
  : WidenBooleans<T>;

export type ConfigMode = 'development' | 'tunnel' | 'staging' | 'production' | 'test';
export type BaseAuthMethods = 'passkey' | 'oauth' | 'totp' | 'magic' | 'sso' | 'lti';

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
  /** Claim naming the institution; a connection accepts a list of its values. */
  tenantClaim: string;
  /** Claims copied to the identity row, never read for authorization. */
  snapshotClaims: readonly string[];
  /** Institutions run their domains' mailboxes: a sign-in proves an address on its connection's domains. */
  addressAuthority: boolean;
  /** `acr` values that assert MFA, which start a sign-in stepped up; none when unset. */
  mfaAcr?: readonly string[];
}
/** OAuth providers the template supports; `enabledOAuthProviders` picks from them. */
export const oauthProviders = ['github', 'google', 'microsoft'] as const;
export type BaseOAuthProviders = (typeof oauthProviders)[number];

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
  /** User profile sheets; off, people show by name and avatar and `getUser` answers 404. */
  userProfiles: boolean;
  /** Pasted URLs become cards; off, `resolveLinkCard` and `importLinkImage` answer 404. */
  linkCards: boolean;
}

/** `live` for customers, `test` for staff and automated runs, `demo` for a visitor's throwaway. */
export const tenantKindValues = ['live', 'test', 'demo'] as const;
export type TenantKind = (typeof tenantKindValues)[number];

/** A tenant cap; `0` allows none. */
export type RestrictionCap = number | 'unlimited';

type QuotaKeyOf<T extends ConfigStringArrays> = (T['entityTypes'][number] & string) | 'serviceAccount' | 'apiKey' | 'ltiConnection';

/** What a tenant kind takes part in; `Q` is the quota keys. */
export interface TenantKindConfig<Q extends string = string> {
  /** Shown in admin tenant and organization lists that name no kind. */
  listed: boolean;
  /** Its channels, members and active days count; a member counts by one membership in a counted kind. */
  counted: boolean;
  /** May invite, which emails third parties. */
  invitations: boolean;
  /** May share publicly: share links to product rows and their link previews. */
  publicSharing: boolean;
  /** The operator hears of its tenants' creation and removal. */
  operatorEmails: boolean;
  /** Laid over `defaultRestrictions` at a tenant's creation. */
  restrictions?: {
    quotas?: Partial<Record<Q, RestrictionCap>>;
    rateLimits?: Partial<{ apiPointsPerHour: RestrictionCap; invitationEmailsPerDay: RestrictionCap }>;
  };
}

/** A visitor's demo (`has.demos`). */
export interface DemoConfig {
  /** Demos a day across all visitors; past it `createDemo` answers 503. */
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

/** An app's own service, a backend module's `service` run when `SERVICE` names it; a mode file sets `enabled` alone. */
export interface AppBackendServiceConfig extends AppServiceConfig {
  /** Service-bound secrets it reads; `Uppercase` keeps each name literal for env-service-secrets.ts. */
  reads?: readonly Uppercase<string>[];
  /** A `createBaseApp` listener, whose middleware opens each request's server span. */
  tracedRequests?: true;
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
  /** In bytes, per file. */
  maxFileSize: number;
  maxFilesPerUpload: number;
  /** Avatars, channel images and the editor's image block. */
  imageTypes: string[];
  /** Attachments and the editor's file block. */
  attachmentTypes: string[];
}

/** Attachments a device keeps in IndexedDB for offline use, and their transfers. */
export interface LocalBlobStorageConfig {
  enabled: boolean;
  /** In bytes; a larger file keeps only its previews. */
  maxFileSize: number;
  /** In bytes, per device across organizations: the largest offline tier's budget. */
  maxTotalSize: number;
  /** Content-type patterns (`image/*`) a kept file matches, empty for any; previews are always kept. */
  allowedContentTypes: string[];
  /** Content-type patterns never kept offline, previews aside. */
  excludedContentTypes: string[];
  downloadConcurrency: number;
  downloadRetryAttempts: number;
  uploadRetryAttempts: number;
  uploadRetryDelays: readonly number[];
}

/** Periods in days, the same for every tenant; the rule that applies a period names what it counts from. */
export interface RetentionConfig {
  /** Activity history, notifications and seen marks. */
  activityDays: number;
  /**
   * A deleted product row with its files and document, and a deleted tenant, which a system admin can restore until then.
   * More than 30: a device away longer, less 30 days, starts over.
   */
  deletedDays: number;
  /**
   * A row made ahead of its use that nothing used, from its creation: an owned embedded row no live host names, which
   * counts toward the quota meanwhile, and an account an LTI member import made, until its holder signs in. At least 1.
   */
  unusedDays: number;
  /** A demo tenant, with its contents and account, from its creation. */
  demoTenantDays: number;
  /** Sessions, single-use tokens, API keys and OAuth server records, from their end or use; an API key that never ends stays. */
  signInRecordDays: number;
  /** Known devices, from their last sign-in, and push subscriptions, from when they were last seen. */
  deviceDays: number;
  /** Contact messages, waitlist entries and info requests. */
  requestDays: number;
  /** A pending invitation, from the last of creation, release and resend; a held one goes with its draft channel. */
  invitationDays: number;
  /** A declined invitation; until then no invite emails its address. */
  declinedInvitationHoldDays: number;
  /** An export and its zips, from when it is ready. */
  bundleDaysAfterReady: number;
  /** Work that never finished: an LTI connection its registration left pending, an export still building or failed. */
  unfinishedDays: number;
  /** Backups, from when each is made, enforced by infra; they serve disasters only. */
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
  /** Shown on the contact page; receives requests and tenant removal reports. */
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
  /** The host's id array; for one reference, a `<hostColumn>Id` that retention reads and the reference strip skips. */
  readonly hostColumn: string;
  /** `owned`: retention deletes unreferenced rows; the default `shared` only strips dead ids from hosts. */
  readonly lifecycle?: 'shared' | 'owned';
}

/**
 * A product row bound to a host row: whoever reads the host reads it, and lists of its type leave it out.
 * @see cella/docs/PERMISSIONS.md
 */
export interface ProductBinding<P extends string = string> {
  readonly boundProductType: P;
  readonly hostProductType: P;
  /** Its host column: null when unbound, set at create or once by a draft before publishing. */
  readonly column: string;
}

/** A menu section of `entityType` rows, each with its `nestedType` rows. A membership under a parent row requires one in that row. */
export interface MenuStructureItem<C extends string = string, S extends string = C> {
  entityType: C;
  nestedType: S | null;
  /** The membership field naming the parent row; the `entityType` id column by default. */
  parentIdField?: string;
}

/** The string-array config properties, one generic parameter that keeps their literal types. */
export interface ConfigStringArrays {
  entityTypes: readonly string[];
  channelEntityTypes: readonly string[];
  productEntityTypes: readonly string[];
  seenTrackedProductTypes: readonly string[];
  entityActions: readonly string[];
  resourceTypes: readonly string[];
  systemRoles: readonly string[];
  tokenKinds: readonly string[];
  languageCodes: readonly string[];
  uploadTemplateIds: readonly string[];
}

const singletonSlots = ['account.settings', 'account.preferences', 'home.sections', 'user.profile', 'system.tabs'] as const;

export type SingletonSlot = (typeof singletonSlots)[number];

/** A channel's slots, the only ones its row stores an arrangement for. */
export type ChannelSlotOf<C extends string> = `${C}.settings` | `${C}.tabs`;

/** Every slot of an app whose channel types are `C`. */
export type SlotOf<C extends string> = ChannelSlotOf<C> | SingletonSlot;

/** By placement id; an unknown id is skipped, leaving its placement in view. */
export interface SlotArrangement {
  /** Shown first, in this order; the rest follow their declared `order`. */
  readonly order?: readonly string[];
  /** Left off the slot, `locked` ones included. */
  readonly hidden?: readonly string[];
}

/** How the app navigates; `C` is its channel types. */
export interface NavigationConfig<C extends string = string> {
  /** `false`: the menu stays open on desktop and a floating button opens it on phones. */
  navBar: boolean;
  /** One menu of all sections, or one organization's at a time. */
  menu: 'all' | 'perOrganization';
  /** Channel types whose page tabs move from the page header into the menu. */
  pageTabs: Partial<Record<C, 'menu'>>;
  /**
   * Nav bar buttons in order; unset, the `base` items of `nav-items.tsx` but home, then its `footer` items.
   * An item left out without a hotkey in `app-nav.tsx` is unreachable.
   */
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

/** The config an app must satisfy; `T` keeps arrays literal for Drizzle's strict enums. */
export interface RequiredConfig<T extends ConfigStringArrays = ConfigStringArrays> {
  entityTypes: T['entityTypes'];
  channelEntityTypes: T['channelEntityTypes'];
  productEntityTypes: T['productEntityTypes'];
  seenTrackedProductTypes: T['seenTrackedProductTypes'];
  entityIdColumnKeys: { readonly [K in T['entityTypes'][number] & string]: `${K}Id` };
  entityActions: T['entityActions'];
  resourceTypes: T['resourceTypes'];
  productEmbeddings: readonly ProductEmbedding<T['productEntityTypes'][number] & string>[];
  /** At most one binding per bound type. */
  productBindings: readonly ProductBinding<T['productEntityTypes'][number] & string>[];
  menuStructure: readonly MenuStructureItem<T['channelEntityTypes'][number] & string>[];
  navigation: NavigationConfig<T['channelEntityTypes'][number] & string>;
  arrangements: Partial<Record<SlotOf<T['channelEntityTypes'][number] & string>, SlotArrangement>>;
  attachmentUploadTargets: readonly (T['channelEntityTypes'][number] & string)[];
  memberCountProductTypes: readonly (T['productEntityTypes'][number] & string)[];
  /** Product types the app leaves out: routes naming one in `xEnabledBy` answer 404. */
  switchedOffProductTypes: readonly (T['productEntityTypes'][number] & string)[];
  /** Product types numbered per home channel, with their share link letter: `/{code}/a7`. */
  numberedProducts: { readonly [K in T['productEntityTypes'][number] & string]?: string };
  defaultRestrictions: {
    /** Hard caps per tenant. */
    quotas: Record<QuotaKeyOf<T>, RestrictionCap>;
    /** Points per actor, emails per tenant (resends too); `unlimited` points means the global ceiling. */
    rateLimits: { apiPointsPerHour: RestrictionCap; invitationEmailsPerDay: RestrictionCap };
    /** Members may consent to an unregistered OAuth client by its Client ID Metadata Document. */
    allowUnregisteredClients: boolean;
  };
  selfServiceTenantsPerUser: number;
  tenantKinds: Record<TenantKind, TenantKindConfig<QuotaKeyOf<T>>>;
  demo: DemoConfig;
  retention: RetentionConfig;

  systemRoles: T['systemRoles'];

  tokenKinds: T['tokenKinds'];

  languageCodes: T['languageCodes'];

  uploadTemplateIds: T['uploadTemplateIds'];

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
  enabledOAuthProviders: readonly BaseOAuthProviders[];
  ltiFrameAncestors: string[];
  /** Asks LTI platforms for each person's email beside their name. */
  ltiAsksEmail?: true;
  federations: Record<string, FederationConfig>;
  totp: TotpConfig;
  maxSessionsPerUser: number;
  maxEmbeddedSessionsPerUser: number;
  maxDevicesPerUser: number;
  maxPushSubscriptionsPerUser: number;

  apiVersion: string;
  cookieVersion: string;
  clientCacheVersion: number;

  apiDescription: string;

  pageSizes: PageSizesConfig;
  /** In bytes, the largest request body the API reads. */
  maxBodySize: number;

  s3: S3ConfigInput;
  /** Media asset CDN origin; the public bucket's CDN URL by default. */
  mediaAssetOrigin: string;
  uploads: UploadsConfig;
  localBlobStorage: LocalBlobStorageConfig;

  gleapToken: string;
  mapStyleUrls: { light: string; dark: string };
  /** MapLibre zoom of the contact map: 3 shows Europe, 14 a few streets. */
  mapZoom: number;
  /** Report addresses, empty for none. */
  monitoring: {
    /**
     * The browser's Sentry DSN. A local page reports to it only with `VITE_MONITORING=true`,
     * and a portless `localhost` DSN takes the app's origin there.
     */
    dsn: string;
    /**
     * OTLP/HTTP base URL of every service's telemetry, keyed by `OTEL_EXPORTER_OTLP_HEADERS`.
     * A machine's `OTEL_EXPORTER_OTLP_ENDPOINT` overrides it.
     */
    otlpEndpoint: string;
  };
  /** Hosts a Web Push subscription endpoint may name; `*.` matches any subdomain. */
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
