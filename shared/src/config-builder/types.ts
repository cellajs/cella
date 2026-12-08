/**
 * A boolean or number leaf as its base type. The default config's `satisfies` keeps a literal `true` or `1` where the
 * contextual type is a union, so without this a mode file could not set the leaf to anything else, and a reader's
 * `if (!flag)` would narrow to never.
 */
export type WidenScalars<T> = T extends boolean
  ? boolean
  : T extends number
    ? number
    : T extends (...args: never[]) => unknown
      ? T
      : T extends object
        ? { [K in keyof T]: WidenScalars<T[K]> }
        : T;

/** What a mode file may override: any part of the default config, scalars widened. */
export type DeepPartial<T> = T extends object
  ? {
      [P in keyof T]?: DeepPartial<T[P]>;
    }
  : WidenScalars<T>;

export type ConfigMode = 'development' | 'tunnel' | 'staging' | 'production' | 'test';
export type BaseAuthStrategies = 'passkey' | 'oauth' | 'totp' | 'magic' | 'sso' | 'lti';

/**
 * An identity federation institutions sign in through (the `sso` method): public metadata only. The key it sits
 * under in `federations` is the session strategy, the identities provider slug and the env prefix of its client
 * secret (`SSO_<KEY>_CLIENT_ID`, `SSO_<KEY>_CLIENT_SECRET`).
 */
export interface FederationConfig {
  /** Shown on sign-in buttons and in session lists. */
  name: string;
  /**
   * Relative URL of the federation's logo in the frontend's public folder. Its "sign in with your institution" button
   * shows the logo in place of the generic icon and of the federation's name; use the file the federation publishes,
   * unaltered.
   */
  logoUrl?: string;
  /** OIDC issuer; endpoints come from its discovery document. */
  issuer: string;
  /** SAML metadata feed listing the federation's institutions (entity ids, names, logos, domains); optional. */
  idpMetadataUrl?: string;
  /** The federation's test issuer and metadata feed, which every mode but production signs in through. */
  sandbox?: { issuer: string; idpMetadataUrl?: string };
  scopes: readonly string[];
  clientAuthMethod: 'client_secret_basic' | 'client_secret_post';
  /** The claim that names the institution; a connection accepts a list of its values. */
  tenantClaim: string;
  /** Claims kept as a snapshot on the identity row; nothing in the template reads them for authorization. */
  snapshotClaims: readonly string[];
  /**
   * Whether the federation's institutions operate the mailboxes of their domains, so a sign-in proves an address on
   * one of its connection's domains.
   */
  addressAuthority: boolean;
  /**
   * The `acr` values by which an institution asserts it used multi-factor authentication. A sign-in carrying one starts
   * stepped up, as a second factor would. Absent or empty: no SSO sign-in of this federation counts as a factor.
   */
  mfaAcr?: readonly string[];
}
/** The OAuth providers the template signs in with; `enabledOAuthProviders` picks among them. */
export const oauthProviders = ['github', 'google', 'microsoft'] as const;
export type BaseOAuthProviders = (typeof oauthProviders)[number];

/** Only host and region are required; app-config derives the rest from the slug. */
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

export interface HasFlagsConfig {
  pwa: boolean;
  /** Web Push delivery for notifications; sending also needs VAPID_* backend env vars. */
  push: boolean;
  /** Comment and reply emails: shows the preference in the account settings and mails those who turn it on. */
  commentEmails: boolean;
  selfRegistration: boolean;
  waitlist: boolean;
  uploads: boolean;
  chatSupport: boolean;
  /** Visitors can take a demo (`createDemo`): a throwaway account with a `demo` tenant, signed in by a `demo` session. */
  demos: boolean;
  /** The app as an LTI platform: organization admins install LTI tools that register by Dynamic Registration. Needs `services.oauth`. */
  ltiPlatform: boolean;
  /** Anyone may read the counts of users and channels (`getPublicCounts`), for a public page. */
  publicCounts: boolean;
  /**
   * A user's profile sheet, opened from their name, avatar or mention and from the search, and read through `getUser`.
   * Off, people show by name and avatar alone, and `getUser` answers 404.
   */
  userProfiles: boolean;
  /**
   * A member's pasted URL becomes a card: the API reads the page's head and copies its preview image and icon to the
   * public bucket (`resolveLinkCard`, `importLinkImage`). Off, both answer 404.
   */
  linkCards: boolean;
}

/**
 * What a tenant is for: `live` serves customers, `test` serves staff and automated runs (the showcase seed, e2e and
 * pentest runs), `demo` is a visitor's throwaway. Each kind's behavior comes from `tenantKinds`.
 */
export const tenantKindValues = ['live', 'test', 'demo'] as const;
export type TenantKind = (typeof tenantKindValues)[number];

/** A tenant cap: how many it allows, `0` none, or `unlimited`. */
export type RestrictionCap = number | 'unlimited';

/** The keys a tenant quota names: every entity type, then machine actors, their keys and LTI connections. */
type QuotaKeyOf<T extends ConfigStringArrays> = (T['entityTypes'][number] & string) | 'serviceAccount' | 'apiKey' | 'ltiConnection';

/** What a tenant kind takes part in; `Q` names the keys a quota can take. */
export interface TenantKindConfig<Q extends string = string> {
  /** Shown in the admin lists of tenants and organizations when the request names no kind. */
  listed: boolean;
  /** Counted in the public counts, with the members such tenants alone hold. */
  counted: boolean;
  /** May invite, which mails third parties. */
  invitations: boolean;
  /** May share with the public: a share link to a product row, a link preview of its content. */
  publicSharing: boolean;
  /** The operator hears of a tenant of this kind being created or removed. */
  operatorNotices: boolean;
  /** Laid over `defaultRestrictions` when a tenant of this kind is created. */
  restrictions?: {
    quotas?: Partial<Record<Q, RestrictionCap>>;
    rateLimits?: Partial<{ apiPointsPerHour: RestrictionCap; invitationEmailsPerDay: RestrictionCap }>;
  };
}

/** A visitor's demo (`has.demos`). */
export interface DemoConfig {
  /** Demos created a day across every visitor; past it `createDemo` answers 503. */
  perDay: number;
}

/** A service of the app: whether it runs, and the port it listens on as app number 0 (`devAppIndex` moves it). */
export interface AppServiceConfig {
  enabled: boolean;
  port: number;
  /** A second listener only the private network reaches; the backend's, for the CDC socket and the Yjs relay's routes. */
  internalPort?: number;
}

/** A worker of the backend's bundle that the app runs (`appWorkers`). */
export interface AppWorker {
  /** The path it serves under the origin; none for a worker that serves no request but its health. */
  path?: `/${string}`;
  /** The service-bound secrets it reads (`serviceSecrets` in backend/src/env-service-secrets.ts). */
  reads?: readonly string[];
  /**
   * Set for a listener that serves a base app (`createBaseApp`): each request then makes the one server span of the base
   * app's tracing middleware. On any other listener its requests make no span.
   */
  baseApp?: true;
}

export interface TotpConfig {
  intervalInSeconds: number;
  gracePeriodInSeconds: number;
  digits: number;
}

export interface UppyRestrictionsConfig {
  maxFileSize: number;
  maxNumberOfFiles: number;
  allowedFileTypes: string[];
  maxTotalFileSize: number;
  minFileSize: number | null;
  minNumberOfFiles: number | null;
  requiredMetaFields: string[];
}

/** Which attachments a device keeps in IndexedDB for offline use, and how it downloads and uploads them. */
export interface LocalBlobStorageConfig {
  enabled: boolean;
  /** Bytes of the largest file a device keeps for offline use; a larger one keeps only its previews. */
  maxFileSize: number;
  /** Bytes downloaded files may take on one device, across organizations: the budget of the largest offline files tier. */
  maxTotalSize: number;
  /** Content-type patterns (`image/*`) a kept file must match, empty for any; previews are kept whatever the type. */
  allowedContentTypes: string[];
  /** Content-type patterns whose file no device keeps offline; their previews are kept. */
  excludedContentTypes: string[];
  downloadConcurrency: number;
  downloadRetryAttempts: number;
  uploadRetryAttempts: number;
  uploadRetryDelays: readonly number[];
}

/** Periods in days. A tenant cannot change them: they bound what the operator keeps for every organization. */
export interface RetentionConfig {
  /** Activity history, notifications and seen marks. */
  activityDays: number;
  /** A deleted row, its files and its collaborative document, from the delete; a device may stay away this long, less 30 days, before it starts over. */
  deletedItemsDays: number;
  /** A row of an owned embedding that no live host names, from its creation: a file uploaded into a form waits this long for its host, and a removed one counts toward the quota as long. At least 1. */
  unreferencedItemsDays: number;
  /** A deleted tenant (an organization deleted, or a contract ended), from the deletion; a system admin can restore it until then. */
  deletedTenantDays: number;
  /** A demo tenant, from its creation; it goes with everything in it and the account that took it. */
  demoTenantDays: number;
  sessionDaysAfterExpiry: number;
  tokenDaysAfterExpiry: number;
  deviceDaysSinceSignIn: number;
  /** An API key, from its revocation or else its expiry; a key that never ends stays. */
  apiKeyDaysAfterEnd: number;
  oidcPayloadDaysAfterUse: number;
  /** Requests of every kind: contact messages, waitlist entries and info requests. */
  requestDays: number;
  /**
   * A pending invitation, from the latest of its creation, the publish that released it and a manager's last send; a
   * held one goes with its draft channel.
   */
  invitationDays: number;
  /** A declined invitation, from the decline: until the sweep removes it, no invite mails its address. */
  declinedInvitationHoldDays: number;
  rateLimitDaysAfterWindow: number;
  pushSubscriptionDaysUnseen: number;
  /** An LTI connection still pending its platform's answer to the registration, from its creation: a failed registration. */
  pendingLtiConnectionDays: number;
  /**
   * An account an LTI member import made, from its creation, once it holds no membership and its connection is gone:
   * one that ever signed in stays.
   */
  unlaunchedLtiAccountDays: number;
  /** An export and its zips, from when it is ready to download. */
  bundleDaysAfterReady: number;
  /** An export that never became ready, building or failed, from its last change, or its creation when it never changed. */
  unfinishedBundleDays: number;
  /**
   * Every copy outside the live data, from when it is made: the daily database backups, the backup and dump before a
   * reset or a teardown, and an uploaded file's earlier versions. Infra applies it; backups serve disasters only.
   */
  backupDays: number;
}

/** The nav bar's behavior. Its widths are `--container-sidebar`, `-sidebar-collapsed` and `-nav-sheet` in tailwind.css. */
export interface ThemeNavigationConfig {
  /** Labels beside the nav bar's icons, on the wide bar. */
  sidebarTextLabels: boolean;
}

/**
 * Mail colors, each `#rrggbb`: mail clients read neither CSS variables nor oklch. Mail is light-only, and a client that
 * recolors it for dark mode leaves a dark fill alone. So the button's edge, or a mid-tone fill, must stand out on white
 * and on a dark panel; `backend/tests/emails/email-colors.test.ts` checks the ratios.
 */
export interface ThemeEmailConfig {
  /** Behind the panel, and the tile baked into the mail logo. */
  page: string;
  panel: string;
  text: string;
  /** Fine print: the footer, request details and a closing note. */
  muted: string;
  link: string;
  button: string;
  /** The button's 2px border: its shape where a client darkens the panel and leaves a dark fill alone. */
  buttonEdge: string;
  buttonLabel: string;
  /** The panel's edge and its divider. */
  border: string;
}

/** An icon of the web app manifest, as `pnpm cella brand` lists the files it wrote. */
export interface ManifestIcon {
  src: string;
  /** `<width>x<height>` in pixels. */
  sizes: string;
  type: string;
  purpose?: 'any' | 'maskable' | 'monochrome';
}

/**
 * What `pnpm cella brand` writes to `shared/config/brand.gen.ts` from `brand/`. The builder fills `theme.colors`,
 * `theme.email` and `asciiArt` from it, and a file of another shape fails the typecheck there.
 */
export interface BrandOutput {
  /** The logo's ink per mode, which `--logo-ink` carries in CSS. */
  logoInk: { light: string; dark: string };
  /** The tile behind the app icons, and the manifest's background color. */
  appIconGround: string;
  /** The space between mark and name, as a share of the mark's height. */
  lockupGap: number;
  mail: ThemeEmailConfig;
  /** The colors a user picks from for `--brand`, by name; empty offers none. */
  themes: Readonly<Record<string, string>>;
  /** Startup banner in the browser console and the API log, one string per line; empty prints none. */
  asciiArt: readonly string[];
  manifestIcons: readonly ManifestIcon[];
}

export interface ThemeConfig {
  navigation: ThemeNavigationConfig;
  strokeWidth: number;
  screenSizes: Record<string, string>;
  /**
   * How a channel's or a user's page opens: `cover`, a cover band with the avatar and name on a frosted bar at its foot,
   * or `line`, one line in the page column with a small avatar, the name and the page's controls. Unset, the cover.
   */
  pageHeader?: 'cover' | 'line';
}

export interface CompanyAddress {
  streetAddress: string;
  postalCode: string;
  city: string;
  /** The country's ISO 3166-1 alpha-2 code (AEP-143 region code), shown as its name in the reader's language. */
  regionCode: string;
  /** Link behind "Get directions" and the address on the contact page. */
  directionsUrl?: string;
  /** Where the contact map puts the company; without it the map stays hidden. */
  coordinates?: { lat: number; lng: number };
}

/** The organization behind the app, as its legal pages, contact page, footer and emails name it. */
export interface CompanyConfig {
  /** The legal name, which the terms, the privacy policy and `{{company}}` in translations use. */
  name: string;
  /** Shown on the contact page, and where requests and tenant removals are reported. */
  email: string;
  phone?: string;
  address?: CompanyAddress;
  /** One line as the legal pages print it, such as "Chamber of Commerce (KvK): 578 25 920". */
  registration?: string;
  vatNumber?: string;
  scheduleCallUrl?: string;
  socialUrl?: string;
  /** A chat room link, such as a matrix.to address. */
  chatUrl?: string;
}

/**
 * A product entity embedded as an id array inside a host product entity. `lifecycle: 'owned'`
 * lets the nightly retention run delete embedded rows no live host references, once they are past
 * `retention.unreferencedItemsDays`; the default 'shared' only strips references to dead rows.
 */
export interface ProductEmbedding<P extends string = string> {
  readonly embeddedProductType: P;
  readonly hostProductType: P;
  /**
   * The host's id array column. A host that holds a single reference has no such array but a `<hostColumn>Id` column,
   * which the reference strip skips and the retention run reads as one id.
   */
  readonly hostColumn: string;
  readonly lifecycle?: 'shared' | 'owned';
}

/**
 * A product row that names one host row of another product type in `column` and is part of it: it reads where its
 * host row reads, and it is on none of its own type's lists. @see cella/docs/PERMISSIONS.md
 */
export interface ProductBinding<P extends string = string> {
  readonly boundProductType: P;
  readonly hostProductType: P;
  /** The bound type's id column naming its host: null on a row that is not bound, set at create or at a draft's publish. */
  readonly column: string;
}

/**
 * A `menuStructure` section: the channel type `C` it lists, and the channel type `S` nested under each of its items. A
 * type nested under a parent may have a section of its own too, which lists the memberships filed under no parent.
 */
export interface MenuStructureItem<C extends string = string, S extends string = C> {
  entityType: C;
  subentityType: S | null;
  /**
   * A subentity membership auto-creates one on the parent, by default with the least-privileged
   * fitting role (`member` where the parent vocabulary has it). `carryRole` keeps the invited
   * role when the parent vocabulary also has it (courseSection `student` to course `student`), and
   * refuses an invitation whose carried role outranks the inviter's own on the parent.
   */
  carryRole?: boolean;
  /** `false`: nobody hides a membership of `entityType`, for a channel that only groups others. On by default. */
  hideable?: boolean;
}

/** All readonly string-array config properties, grouped as one generic parameter so literal types survive. */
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

/** The placement surfaces that exist once per app; the rest belong to a channel. */
const singletonSlots = ['account.settings', 'account.preferences', 'home.sections', 'user.profile', 'system.tabs'] as const;

export type SingletonSlot = (typeof singletonSlots)[number];

/** A channel's own placement surfaces; the only ones a channel row can store an arrangement for. */
export type ChannelSlotOf<C extends string> = `${C}.settings` | `${C}.tabs`;

/** Every placement surface of an app whose channel types are `C`. */
export type SlotOf<C extends string> = ChannelSlotOf<C> | SingletonSlot;

/** The app's arrangement of one surface, by placement id. An id that names no placement is skipped: a misspelled or renamed one leaves its placement in view. */
export interface SurfaceArrangement {
  /** Shown first, in this sequence; the other placements follow in their declared `order`. */
  readonly order?: readonly string[];
  /** Left off the surface, `locked` ones included. */
  readonly hidden?: readonly string[];
}

/** How the app navigates; `C` is the app's channel types. */
export interface NavigationConfig<C extends string = string> {
  /** The strip of nav buttons, left on desktop and at the bottom on phones. `false`: the menu stays open beside the page on desktop, and a floating button opens it on phones. */
  navBar: boolean;
  /** `all`: every menu section in one menu. `perOrganization`: one organization at a time, picked with a nav bar button each, or a switcher in the menu header. */
  menu: 'all' | 'perOrganization';
  /** Channel types whose page tabs show in the menu, under the channel, in place of the page header's tab bar. */
  pageTabs: Partial<Record<C, 'menu'>>;
  /**
   * The nav bar's buttons in order, on desktop and on phones; the first carries the brand intro and loader. Unset, the
   * template's bar: every `base` item of `nav-items.tsx` but home, then its `footer` items. With a menu per organization
   * the desktop rail draws home and the menu itself. An item left out has no button: one without a hotkey
   * (`app-nav.tsx`) then has no way in.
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
  /** The homeserver's client-server base URL, such as `https://matrix-client.matrix.org`. */
  homeserverUrl: string;
  /** The room id (`!…:server`) of an unencrypted room the bot is invited to. */
  systemRoomId: string;
}

/**
 * The config an app must satisfy (`satisfies RequiredConfig` in its default.ts). The generic keeps
 * arrays as literal tuples (`['organization']`, not `readonly string[]`) so Drizzle v1 gets strict enums.
 */
export interface RequiredConfig<T extends ConfigStringArrays = ConfigStringArrays> {
  entityTypes: T['entityTypes'];
  channelEntityTypes: T['channelEntityTypes'];
  productEntityTypes: T['productEntityTypes'];
  seenTrackedProductTypes: T['seenTrackedProductTypes'];
  entityIdColumnKeys: { readonly [K in T['entityTypes'][number] & string]: `${K}Id` };
  entityActions: T['entityActions'];
  resourceTypes: T['resourceTypes'];
  productEmbeddings: readonly ProductEmbedding<T['productEntityTypes'][number] & string>[];
  /** Product types whose rows can be part of one host row, at most one binding per bound type; none when absent. */
  productBindings?: readonly ProductBinding<T['productEntityTypes'][number] & string>[];
  menuStructure: readonly MenuStructureItem<T['channelEntityTypes'][number] & string>[];
  navigation: NavigationConfig<T['channelEntityTypes'][number] & string>;
  surfaces: Partial<Record<SlotOf<T['channelEntityTypes'][number] & string>, SurfaceArrangement>>;
  attachmentUploadTargets: readonly (T['channelEntityTypes'][number] & string)[];
  memberStatProductTypes: readonly (T['productEntityTypes'][number] & string)[];
  /** Product types the app does not offer: a route that names one in `xEnabledBy` answers 404. */
  switchedOffProductTypes: readonly (T['productEntityTypes'][number] & string)[];
  /** Product types numbered per home channel, each with the lowercase letter its share links carry: `/{code}/a7`. */
  numberedProducts: { readonly [K in T['productEntityTypes'][number] & string]?: string };
  defaultRestrictions: {
    /** Hard caps per tenant on entity types, machine actors and their keys, and LTI connections: one per key. */
    quotas: Record<QuotaKeyOf<T>, RestrictionCap>;
    /**
     * API points per hour per actor; invitation mails per day the tenant sends, new and resent alike. `unlimited` lifts
     * the tenant's points cap to the global ceiling and its mail cap altogether.
     */
    rateLimits: { apiPointsPerHour: RestrictionCap; invitationEmailsPerDay: RestrictionCap };
    /** Whether members may consent to an OAuth client with no registration: an AI client naming a Client ID Metadata Document. */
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

  /** The app's one origin, scheme and host; every service URL is a path under it (`servicePaths`). */
  origin: string;
  devAppIndex: number;
  services: Record<string, AppServiceConfig>;
  singleVM: boolean;
  trustedProxyHops: number;
  aboutUrl: string;
  statusUrl: string;
  productionUrl: string;
  /** The app's public GitHub repository; the docs link a repository path under its `/blob/main/`. */
  repositoryUrl?: string;
  defaultRedirectPath: string;

  supportEmail: string;
  senderEmail: string;
  securityEmail: string;

  has: HasFlagsConfig;
  /** Unset, the app takes no shares. */
  shareTarget?: ShareTargetConfig;
  /** Unset, system messages go out by mail. */
  matrix?: MatrixConfig;

  enabledAuthStrategies: readonly BaseAuthStrategies[];
  enabledOAuthProviders: readonly BaseOAuthProviders[];
  ltiFrameAncestors: string[];
  /** Set, the app as an LTI tool asks a platform for each person's email beside their name; unset, for the name alone. */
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
  /** The largest request body the API reads, in bytes, whatever its content type. */
  maxBodySize: number;

  s3: S3ConfigInput;
  /** Origin of the media asset CDN; the public bucket's CDN URL unless an app sets one. */
  mediaAssetOrigin: string;
  uppy: { defaultRestrictions: UppyRestrictionsConfig };
  localBlobStorage: LocalBlobStorageConfig;

  gleapToken: string;
  mapStyleUrls: { light: string; dark: string };
  /** MapLibre zoom of the contact map: 3 shows Europe, 14 a few streets. */
  mapZoom: number;
  /**
   * Where the browser reports errors and sessions: a Sentry envelope DSN, no secret, empty for none. In a local mode one
   * on `localhost` without a port names the app itself and takes the app's origin. `VITE_MONITORING_DSN` of the machine
   * overrides it in development and tunnel.
   */
  monitoring: { dsn: string };
  /** Hosts a Web Push subscription endpoint may name; `*.` matches any subdomain. */
  pushServiceHosts: readonly string[];

  theme: ThemeConfig;
  /** Background classes for an avatar or cover without an image, picked per id. */
  placeholderColors: readonly string[];

  defaultLanguageCode: string;
  /** ISO 3166-1 alpha-2 codes a country field suggests after the one the device's timezone points to. */
  commonRegionCodes: readonly string[];
  listDatePrecision: 'day' | 'minute';

  company: CompanyConfig;

  /** Defaults of `user.userFlags`, a bag the user sets key by key; it gates no entitlement. */
  defaultUserFlags: Record<string, boolean>;

  /** Defaults of `organization.organizationFlags`, a bag anyone who may update the organization sets key by key. Never gate an entitlement on it: that belongs in the tenant's `restrictions`, which only system admins write. */
  defaultOrganizationFlags: Record<string, boolean>;

  /**
   * Setup defaults layered under each organization's stored jsonb, read from `organization.setupConfig`. The template
   * ships {}; apps widen the value (e.g. `{ primaryLabels: [...] }`) in their own config. Anyone who may update the
   * organization sets it, so it gates no entitlement.
   */
  defaultSetupConfig: Record<string, unknown>;
}
