// review:reviewed by:flipvanhaaren (2026-12-12, 49730b74)

import { brand } from '../../config/brand.gen.ts';
import { config as defaultConfig } from '../../config/config.default.ts';
import { development } from '../../config/config.development.ts';
import { production } from '../../config/config.production.ts';
import { staging } from '../../config/config.staging.ts';
import { test } from '../../config/config.test.ts';
import { tunnel } from '../../config/config.tunnel.ts';
import { objectEntries, objectKeys, recordFromKeys } from '../utils/object-keys.ts';
import { shiftByAppIndex, shiftByCheckoutOffset, validateDevPorts } from './dev-ports.ts';
import { authPath, servicePaths } from './service-paths.ts';
import type {
  AppServiceConfig,
  BrandOutput,
  CompanyConfig,
  ConfigMode,
  DeepPartial,
  FederationConfig,
  RequiredConfig,
  S3Config,
  ThemeConfig,
  ThemeEmailConfig,
  WidenBooleans,
} from './types.ts';
import { mergeDeep } from './utils.ts';

type BaseConfig = WidenBooleans<typeof defaultConfig>;

type UrlBearingService = 'frontend' | keyof typeof servicePaths;
type BuiltServices = BaseConfig['services'] & Record<UrlBearingService, { publicUrl: string }>;

interface Config extends Omit<BaseConfig, 's3' | 'services' | 'company' | 'repositoryUrl' | 'ltiAsksEmail' | 'theme'> {
  s3: S3Config;
  services: BuiltServices;
  company: CompanyConfig;
  repositoryUrl?: string;
  ltiAsksEmail?: true;
  theme: Omit<BaseConfig['theme'], 'pageHeader'> & Pick<ThemeConfig, 'pageHeader'> & { colors: typeof brand.themes; email: ThemeEmailConfig };
  asciiArt: BrandOutput['asciiArt'];
  mode: ConfigMode;
  isLocal: boolean;
  isDeployed: boolean;
  /** `development` or `tunnel`: the API migrates the database at start, and other services wait for it to respond. */
  isDevStack: boolean;
  appSlug: string;
  devPortOffset: number;
  frontendUrl: string;
  apiUrl: string;
  apiAuthUrl: string;
  yjsUrl: string;
  mcpUrl: string;
  oauthUrl: string;
}

export const configModes = { development, tunnel, staging, production, test } satisfies Record<ConfigMode, DeepPartial<typeof defaultConfig>>;

/** Safety margin subtracted from tombstone retention for clock skew and CDC lag. */
export const syncAwayMarginDays = 30;

/** `'production'` in a service bundle (each service's `rolldown.config.ts` defines it); unset in a source run. */
declare const __BUNDLE_MODE__: ConfigMode | undefined;

const isConfigMode = (name: string): name is ConfigMode => Object.hasOwn(configModes, name);

// With neither APP_MODE nor NODE_ENV, a built service runs as production and needs its production env to start.
const mode = process.env.APP_MODE || process.env.NODE_ENV || (typeof __BUNDLE_MODE__ === 'string' ? __BUNDLE_MODE__ : 'development');

// An unknown mode would boot the default config for the wrong environment without an error.
if (!isConfigMode(mode)) {
  throw new Error(`Invalid config mode "${mode}": must be one of ${Object.keys(configModes).join(', ')} (set APP_MODE or NODE_ENV).`);
}

/** Throws on the first rule the config of mode `name` breaks. */
const validateConfig = (config: BaseConfig, name: ConfigMode) => {
  const rejectConfig = (rule: string) => {
    throw new Error(`Invalid config in ${name} mode: ${rule}`);
  };
  const { services, has, retention, productEmbeddings } = config;

  if (services.mcp.enabled && !services.oauth.enabled) {
    rejectConfig('services.mcp is enabled while services.oauth is off: that breaks the authorization flow.');
  }
  if (has.ltiPlatform && !services.oauth.enabled) {
    rejectConfig('has.ltiPlatform is on while services.oauth is off: that breaks the authorization flow.');
  }
  // The proxies, mounts and service worker read `servicePaths`, the default config's paths: a mode's own path is served nowhere.
  for (const [slug, service] of objectEntries(services)) {
    const { path }: AppServiceConfig = service;
    const { path: defaultPath }: AppServiceConfig = defaultConfig.services[slug];
    if (path !== defaultPath) rejectConfig(`services.${slug}.path differs from the default config's: a service keeps one path in every mode.`);
  }

  // The slug namespaces resource names, the VM's config dir and shell markers: invalid slugs are rejected.
  for (const slug of [config.slug, defaultConfig.slug]) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(slug)) {
      rejectConfig(`slug "${slug}" must be lowercase alphanumeric, hyphen-separated and start with a letter (e.g. "my-app").`);
    }
    if (slug.replace(/-/g, '').length < 4) {
      rejectConfig(`slug "${slug}" must be at least 4 characters (excluding hyphens) for Scaleway registry naming.`);
    }
  }

  // With `deletedDays` at or under the margin, every catchup would trigger a full reset.
  if (retention.deletedDays <= syncAwayMarginDays) rejectConfig(`retention.deletedDays must be more than ${syncAwayMarginDays}.`);

  // Rows are created before the host write that references them; retention must not run between the two.
  if (retention.unusedDays < 1) rejectConfig('retention.unusedDays must be at least 1.');

  // Nightly retention would delete every unreferenced row of a self-embedded owned type.
  if (productEmbeddings.some((embedding) => embedding.lifecycle === 'owned' && embedding.hostProductType === embedding.embeddedProductType)) {
    rejectConfig('productEmbeddings: an owned embedding cannot embed a product type in itself.');
  }

  // Short links identify a product by a single lowercase letter (`/{code}/a7`).
  const linkLetters = Object.values(config.numberedProducts);
  if (linkLetters.some((letter) => !/^[a-z]$/.test(letter)) || new Set(linkLetters).size !== linkLetters.length) {
    rejectConfig('numberedProducts: each letter must be one distinct lowercase letter.');
  }
};

// Checked for every mode: a rule only production breaks fails in development and in CI too.
for (const [name, overrides] of objectEntries(configModes)) validateConfig(mergeDeep(structuredClone(defaultConfig), overrides), name);

// The type comes from the default config so literal types survive for Drizzle v1 strict enum typing.
const merged: BaseConfig = mergeDeep(structuredClone(defaultConfig), configModes[mode]);

const isDeployed = mode === 'production' || mode === 'staging';
const isLocal = !isDeployed;
const isDevStack = mode === 'development' || mode === 'tunnel';

// A federation's sandbox is where every mode but production signs in: its production issuer never sees a test account.
if (mode !== 'production') {
  const federations: Record<string, FederationConfig> = merged.federations;
  for (const federation of Object.values(federations)) {
    if (!federation.sandbox) continue;
    federation.issuer = federation.sandbox.issuer;
    federation.idpMetadataUrl = federation.sandbox.idpMetadataUrl;
  }
}

if (isLocal) shiftByAppIndex(merged);
const configuredHost = new URL(merged.origin).host;
const devPortOffset = isDevStack ? shiftByCheckoutOffset(merged) : 0;
const shiftedHost = new URL(merged.origin).host;
if (isLocal) validateDevPorts(merged);

/** Restores the configured port in `text`'s localhost origin: a generated file reads the same in every checkout. */
export const withConfiguredDevPorts = (text: string): string => text.replaceAll(shiftedHost, configuredHost);

const { origin } = merged;
const publicUrl = (slug: UrlBearingService) =>
  slug === 'frontend' ? origin : `${slug === 'yjs' ? origin.replace(/^http/, 'ws') : origin}${servicePaths[slug]}`;
const apiAuthUrl = `${origin}${authPath}`;

// `services.<slug>.publicUrl` is derived, never authored: infra reads one map of flags, ports and URLs.
const urlBearingServices: UrlBearingService[] = ['frontend', ...objectKeys(servicePaths)];
const services: BuiltServices = Object.assign(
  { ...merged.services },
  recordFromKeys(urlBearingServices, (slug) => ({ ...merged.services[slug], publicUrl: publicUrl(slug) })),
);

// An explicit bucket config shares storage across applications.
const s3 = merged.s3 as S3Config;
s3.publicBucketName ??= `${merged.slug}-public`;
s3.privateBucketName ??= `${merged.slug}-private`;
s3.publicCDNUrl ??= `https://${s3.publicBucketName}.${s3.host}`;
s3.privateCDNUrl ??= `https://${s3.privateBucketName}.${s3.host}`;
merged.mediaAssetOrigin ||= s3.publicCDNUrl;

// The brand is the same in every mode: no mode file can set these keys.
const { themes, mail, asciiArt } = brand satisfies BrandOutput;

/** Runtime config: default config merged with the overrides selected by `APP_MODE` (or `NODE_ENV`). */
export const appConfig: Config = {
  ...merged,
  s3,
  theme: { ...merged.theme, colors: themes, email: mail },
  asciiArt,
  mode,
  isLocal,
  isDeployed,
  isDevStack,
  appSlug: defaultConfig.slug,
  frontendUrl: services.frontend.publicUrl,
  apiUrl: services.backend.publicUrl,
  apiAuthUrl,
  yjsUrl: services.yjs.publicUrl,
  mcpUrl: services.mcp.publicUrl,
  oauthUrl: services.oauth.publicUrl,
  services,
  devPortOffset,
};

type _ConfigSatisfiesRequired = Config extends RequiredConfig ? true : never;
const _configValid: _ConfigSatisfiesRequired = true;
void _configValid;
