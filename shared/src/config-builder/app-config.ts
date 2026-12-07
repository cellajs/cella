import { brand } from '../../config/brand.gen.ts';
import { config as defaultConfig } from '../../config/config.default.ts';
import { development } from '../../config/config.development.ts';
import { production } from '../../config/config.production.ts';
import { staging } from '../../config/config.staging.ts';
import { test } from '../../config/config.test.ts';
import { tunnel } from '../../config/config.tunnel.ts';
import { resolveDevPortOffset, shiftLocalPort } from './dev-port-offset.ts';
import { authPath, servicePaths } from './service-paths.ts';
import type {
  AppServiceConfig,
  BrandOutput,
  CompanyConfig,
  ConfigMode,
  DeepPartial,
  FederationConfig,
  S3Config,
  ThemeConfig,
  ThemeEmailConfig,
  WidenScalars,
} from './types.ts';
import { mergeDeep, recordFromKeys, typedEntries } from './utils.ts';
import { appWorkers } from './workers.app.ts';

/** The default config as readers see it: a literal `true` or `1` of the file is its base type here. */
type BaseConfig = WidenScalars<typeof defaultConfig>;
/** Services whose public URL the builder derives from the origin: the frontend and each service with a path. */
type UrlBearingService = 'frontend' | keyof typeof servicePaths;
type BuiltServices = BaseConfig['services'] & Record<UrlBearingService, { publicUrl: string }>;
// The optional keys come from the interface: a key the app's literal leaves out would be missing from `BaseConfig`.
type Config = Omit<BaseConfig, 's3' | 'services' | 'company' | 'repositoryUrl' | 'ltiAsksEmail' | 'theme'> & {
  s3: S3Config;
  services: BuiltServices;
  company: CompanyConfig;
  repositoryUrl?: string;
  ltiAsksEmail?: true;
  // The brand's keys, from brand.gen.ts: `colors` keeps the app's names, which the type `Theme` reads.
  theme: Omit<BaseConfig['theme'], 'pageHeader'> & Pick<ThemeConfig, 'pageHeader'> & { colors: typeof brand.themes; email: ThemeEmailConfig };
  asciiArt: BrandOutput['asciiArt'];
  mode: ConfigMode;
  /** Development, tunnel and test: a stack on this machine, whose ports `devAppIndex` and the dev port offset move. */
  isLocal: boolean;
  /** Production and staging: a stack behind the load balancer, listening on every interface. */
  isDeployed: boolean;
  /** The default config's slug, the same in every mode: what the app has one of, such as its database containers. */
  appSlug: string;
  devPortOffset: number;
  frontendUrl: string;
  backendUrl: string;
  backendAuthUrl: string;
  yjsUrl: string;
  mcpUrl: string;
  oauthUrl: string;
};
/** Each mode's overrides of the default config, before the builder merges the one `APP_MODE` names. */
export const configModes = { development, tunnel, staging, production, test } satisfies Record<ConfigMode, DeepPartial<typeof defaultConfig>>;

/**
 * The env variable that overrides the origin, for a build or a container whose public address the config does not name.
 * `frontend/vite.config.ts` hands it to the browser bundle, which evaluates this file again.
 */
export const originEnvName = 'APP_ORIGIN';

/** `'production'` in a service bundle (each service's `rolldown.config.ts` defines it); unset in a source run. */
declare const __BUNDLE_MODE__: ConfigMode | undefined;

// APP_MODE names the config; NODE_ENV stands in where it is unset, so a test run or a production container needs no second variable.
// Without either, a built service runs as production and refuses to start without its production env.
const rawMode = process.env.APP_MODE || process.env.NODE_ENV || (typeof __BUNDLE_MODE__ === 'string' ? __BUNDLE_MODE__ : 'development');
// Fail loud: an undefined `configModes` entry would otherwise boot the default configuration
// for the wrong environment with no error.
if (!Object.hasOwn(configModes, rawMode)) {
  throw new Error(`Invalid config mode "${rawMode}": must be one of ${Object.keys(configModes).join(', ')} (set APP_MODE or NODE_ENV).`);
}
const mode = rawMode as ConfigMode;

// MCP takes access tokens only, and the app's authorization server (`services.oauth`) issues them. Checked for every
// mode, so a combination only production has fails in development and in CI too.
for (const [name, overrides] of typedEntries(configModes)) {
  const { services, has } = mergeDeep(structuredClone(defaultConfig), overrides);
  const { mcp, oauth } = services;
  if (mcp.enabled && !oauth.enabled) {
    throw new Error(
      `Invalid config: services.mcp is enabled in ${name} mode while services.oauth is off. MCP calls carry an access token ` +
        'that only the authorization server issues: enable services.oauth in that mode, or turn services.mcp off.',
    );
  }
  // As an LTI platform the app is an issuer: its configuration, registration and launch are the authorization server's.
  if (has.ltiPlatform && !oauth.enabled) {
    throw new Error(
      `Invalid config: has.ltiPlatform is on in ${name} mode while services.oauth is off. The LTI platform's issuer is the ` +
        'authorization server, which serves its configuration, registration and launch: enable services.oauth in that mode, or turn has.ltiPlatform off.',
    );
  }
}

// An app's worker runs on the `services` entry of its name: its flag, its ports and, with a path, its public URL.
for (const name of Object.keys(appWorkers)) {
  if (!Object.hasOwn(defaultConfig.services, name)) {
    throw new Error(`Invalid config: appWorkers names "${name}", which has no services.${name} entry: give it its enabled flag and port there.`);
  }
}

// The type comes from the default config so literal types survive for Drizzle v1 strict enum typing.
const merged: BaseConfig = mergeDeep(structuredClone(defaultConfig), configModes[mode]);

const isDeployed = mode === 'production' || mode === 'staging';
const isLocal = !isDeployed;

// A federation's sandbox is where every mode but production signs in: its production issuer never sees a test account.
if (mode !== 'production') {
  const federations: Record<string, FederationConfig> = merged.federations;
  for (const federation of Object.values(federations)) {
    if (!federation.sandbox) continue;
    federation.issuer = federation.sandbox.issuer;
    federation.idpMetadataUrl = federation.sandbox.idpMetadataUrl;
  }
}

/** The services by slug, as the builder moves their ports. */
const serviceEntries = (): [string, AppServiceConfig][] => Object.entries(merged.services);

/** Moves every service port, the frontend's by `frontendBy` and the others by `othersBy`. */
const shiftServicePorts = (frontendBy: number, othersBy: number) => {
  for (const [slug, service] of serviceEntries()) {
    const by = slug === 'frontend' ? frontendBy : othersBy;
    service.port += by;
    if (service.internalPort !== undefined) service.internalPort += by;
  }
};

/** Moves the localhost origin by `by`, and with it a frame ancestor that names it: the app launching itself in development. */
const shiftLocalOrigins = (by: number) => {
  merged.origin = shiftLocalPort(merged.origin, by);
  merged.ltiFrameAncestors = merged.ltiFrameAncestors.map((ancestor) => shiftLocalPort(ancestor, by));
};

// A second app runs its stack beside the first. A person switches apps by the frontend port's last digit. Each app's
// services keep a block of ten ports and never reach the next app's.
if (isLocal) {
  const index = merged.devAppIndex;
  if (!Number.isInteger(index) || index < 0 || index > 9)
    throw new Error(`Invalid config devAppIndex "${index}": must be a whole number from 0 to 9.`);
  shiftServicePorts(index, index * 10);
  shiftLocalOrigins(index);
}

// A second checkout of the app runs its stack beside the first: the service ports and the localhost origin move
// together by one offset. The env origin override below is taken as given.
const devPortOffset = mode === 'development' || mode === 'tunnel' ? resolveDevPortOffset(Object.values(merged.services)) : 0;
const configuredHost = new URL(merged.origin).host;
if (devPortOffset) {
  shiftServicePorts(devPortOffset, devPortOffset);
  shiftLocalOrigins(devPortOffset);
}
const shiftedHost = new URL(merged.origin).host;

// The Fetch standard's bad ports in reach of these blocks: browsers and Node's fetch refuse them, and the Yjs relay dials `internal` with fetch.
const refusedPorts: number[] = [4045, 4190];
if (isLocal) {
  for (const [slug, service] of serviceEntries()) {
    for (const port of [service.port, service.internalPort]) {
      if (port !== undefined && refusedPorts.includes(port))
        throw new Error(`Dev port ${port} of ${slug} is one fetch refuses: pick another devAppIndex or DEV_PORT_OFFSET.`);
    }
  }
}

/** `text` with this checkout's shifted localhost origin back on the configured port, so a generated file reads the same in every checkout. */
export const withConfiguredDevPorts = (text: string): string =>
  shiftedHost === configuredHost ? text : text.replaceAll(shiftedHost, configuredHost);

// A deploy or a preview that serves the app elsewhere than the config names hands the origin in.
if (process.env[originEnvName]) merged.origin = process.env[originEnvName];

// Every service URL is a path under the origin (`servicePaths`); the Yjs relay's over the matching WebSocket scheme.
const { origin } = merged;
const publicUrl = (slug: UrlBearingService) =>
  slug === 'frontend' ? origin : `${slug === 'yjs' ? origin.replace(/^http/, 'ws') : origin}${servicePaths[slug]}`;
const backendAuthUrl = `${origin}${authPath}`;

// `services.<slug>.publicUrl` is derived, never authored, so infra consumers read one map of flags, ports and URLs.
const urlBearingServices: UrlBearingService[] = ['frontend', ...typedEntries(servicePaths).map(([slug]) => slug)];
const services: BuiltServices = Object.assign(
  { ...merged.services },
  recordFromKeys(urlBearingServices, (slug) => ({ ...merged.services[slug], publicUrl: publicUrl(slug) })),
);

// Scaleway needs a URL-safe slug of at least four non-hyphen characters, and the slug namespaces every resource
// name, the VM's config dir and shell markers, so it starts with a letter. Apps must supply a valid value; this check
// never rewrites it.
const slugPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
for (const slug of [merged.slug, defaultConfig.slug]) {
  if (!slugPattern.test(slug)) {
    throw new Error(`Invalid config slug "${slug}": must be lowercase alphanumeric, hyphen-separated and start with a letter (e.g. "my-app").`);
  }
  if (slug.replace(/-/g, '').length < 4) {
    throw new Error(`Invalid config slug "${slug}": must be at least 4 characters (excluding hyphens) for Scaleway registry naming.`);
  }
}

/** Days of a tombstone's life a returning device leaves unused: they absorb clock differences and the CDC worker's lag before a tombstone it has not read goes. */
export const syncAwayMarginDays = 30;

// A device away longer than a tombstone lives, less the margin, starts its sync over. At or under the margin every catchup would.
if (merged.retention.deletedItemsDays <= syncAwayMarginDays) {
  throw new Error(`[Config] retention.deletedItemsDays must be more than ${syncAwayMarginDays}.`);
}

// A row is created before the host write that names it, and the nightly run must not fall between the two.
if (merged.retention.unreferencedItemsDays < 1) {
  throw new Error('[Config] retention.unreferencedItemsDays must be at least 1.');
}

// The nightly run deletes a row of an owned embedding that no live host names: every row no row of its own type names.
if (merged.productEmbeddings.some((embedding) => embedding.lifecycle === 'owned' && embedding.hostProductType === embedding.embeddedProductType)) {
  throw new Error('[Config] productEmbeddings: an owned embedding cannot embed a product type in itself.');
}

// A bound row is decided through one host row, and that host is never bound itself: the engine follows one reference.
for (const { boundProductType, hostProductType } of merged.productBindings ?? []) {
  const bindings = merged.productBindings ?? [];
  if (bindings.filter((binding) => binding.boundProductType === boundProductType).length > 1) {
    throw new Error(`[Config] productBindings: "${boundProductType}" is bound more than once.`);
  }
  if (bindings.some((binding) => binding.boundProductType === hostProductType)) {
    throw new Error(`[Config] productBindings: "${boundProductType}" is bound to "${hostProductType}", which is bound itself.`);
  }
}

// A share link names its product by letter, `/{code}/a7`, and the edge matches one lowercase letter.
const linkLetters = Object.values(merged.numberedProducts);
if (linkLetters.some((letter) => !/^[a-z]$/.test(letter)) || new Set(linkLetters).size !== linkLetters.length) {
  throw new Error('[Config] numberedProducts: each letter must be one distinct lowercase letter.');
}

// Bucket names and CDN URLs derive from the slug. Explicit bucket config shares storage
// across applications.
const s3 = merged.s3 as S3Config;
s3.publicBucketName ??= `${merged.slug}-public`;
s3.privateBucketName ??= `${merged.slug}-private`;
s3.publicCDNUrl ??= `https://${s3.publicBucketName}.${s3.host}`;
s3.privateCDNUrl ??= `https://${s3.privateBucketName}.${s3.host}`;
merged.mediaAssetOrigin ||= s3.publicCDNUrl;

// The brand is the same in every mode: no mode file can set these keys. An output of another shape fails here.
const { themes, mail, asciiArt } = brand satisfies BrandOutput;

/**
 * The runtime config: the default config, then the mode config `APP_MODE` (or `NODE_ENV`) names, the app's number and
 * the dev port offset on the ports and the origin, the env origin override, with every service URL, the S3 bucket names
 * and the CDN URLs derived, and the brand's keys from `brand.gen.ts`.
 */
export const appConfig = {
  ...merged,
  theme: { ...merged.theme, colors: themes, email: mail },
  asciiArt,
  mode,
  isLocal,
  isDeployed,
  appSlug: defaultConfig.slug,
  frontendUrl: services.frontend.publicUrl,
  backendUrl: services.backend.publicUrl,
  backendAuthUrl,
  yjsUrl: services.yjs.publicUrl,
  mcpUrl: services.mcp.publicUrl,
  oauthUrl: services.oauth.publicUrl,
  services,
  devPortOffset,
} as Config;
