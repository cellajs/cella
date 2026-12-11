import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { parseEnv as parseDotenv } from 'node:util';
import { appConfig, severityLevels } from 'shared';
import { yjsTokenPublicKey } from 'shared/documents/yjs-token';
import { localDatabaseUrl } from 'shared/local-database';
import { checkoutRelease } from 'shared/service/checkout-release';
import { loadRootEnv, nodeEnvs } from 'shared/service/service-env';
import { defaultCdcSlotName } from 'shared/sync/replication';
import { envFlag, parseEnv } from 'shared/utils/parse-env';
import { z } from 'zod';
import { appEnvIssues, appEnvShape } from '#/env.app';
import { missingServiceSecrets, processServices, type ServiceSecret } from '#/env-service-secrets';

loadRootEnv(import.meta.url);
const exampleEnvFile = new URL('../../.env.example', import.meta.url);

/** Minimum length of a signing or authenticating secret; CDC and the Yjs relay apply it to their copies too. */
const minSecretLength = 16;

/** The schema's secrets: the cookie secret list, and each one `secretString` adds. */
const secretNames = new Set(['COOKIE_SECRET']);

const secretString = (name: string, min = minSecretLength) => {
  secretNames.add(name);
  return z.string().min(min, `${name} must be at least ${min} characters`);
};

/** A local stack's database URLs default to the compose containers; a deployed one receives them as runtime secrets. */
const localDatabase = (role: Parameters<typeof localDatabaseUrl>[1]) =>
  appConfig.isLocal ? z.url().default(localDatabaseUrl('dev', role)) : z.url();

/**
 * Secrets still equal to their public `.env.example` value: through a tunnel, anyone could sign cookies with them.
 * @returns The offending names; empty outside tunnel mode or without the example file.
 */
const publishedSecrets = (): string[] => {
  if (appConfig.mode !== 'tunnel' || !existsSync(exampleEnvFile)) return [];
  const example = parseDotenv(readFileSync(exampleEnvFile, 'utf8'));
  return [...secretNames].filter((name) => {
    const published = example[name];
    // A cookie secret list verifies with every entry, so one published entry forges as well as the first.
    // biome-ignore lint/style/noProcessEnv: this file IS the env loader.
    return !!published && !!process.env[name]?.split(',').some((entry) => entry.trim() === published);
  });
};

/**
 * The relay's key that matches the signing key, when the relay's differs: a relay started beside the backend reads
 * the same `.env`, and with another key it refuses every editor token.
 * @returns Undefined when the pair matches or either half is absent, as on a deployed API.
 */
const matchingYjsPublicKey = (privateKey: string | undefined): string | undefined => {
  // biome-ignore lint/style/noProcessEnv: this file IS the env loader.
  const publicKey = process.env.YJS_TOKEN_PUBLIC_KEY;
  if (!privateKey || !publicKey) return;
  const matching = yjsTokenPublicKey(privateKey);
  return matching === publicKey ? undefined : matching;
};

/** Each federation's client id and secret, optional: a federation is live only once both are set. */
const federationSecrets = Object.fromEntries(
  Object.keys(appConfig.federations).flatMap((key) => {
    const prefix = `SSO_${key.toUpperCase()}`;
    return [
      [`${prefix}_CLIENT_ID`, z.string().optional()],
      [`${prefix}_CLIENT_SECRET`, z.string().optional()],
    ];
  }),
) as Record<string, z.ZodOptional<z.ZodString>>;

/** A process whose env fails this schema stops at import. */
const envSchema = z
  .object({
    NODB: envFlag('false'),
    DEBUG: envFlag('false'),
    // A measured development stack, such as a bench's testbed, leaves out the checks of every answer; a test never does.
    SKIP_AUTHORING_CHECKS: envFlag('false'),
    DATABASE_URL: localDatabase('runtime_role'),
    // Admin role, which skips RLS as the tables' owner (no BYPASSRLS); only migrate, seed and maintenance need it.
    DATABASE_ADMIN_URL: appConfig.isLocal ? localDatabase('postgres') : z.url().optional(),
    // admin_role's password when the roles are created; unset, it takes the runtime role's from DATABASE_URL.
    DATABASE_ADMIN_ROLE_PASSWORD: z.string().optional(),
    // Runtime pool ceiling; each deployed service sets its own in cella/infra/description.yml against max_connections.
    DATABASE_POOL_MAX: z.coerce.number().default(20),
    // Milliseconds a runtime statement may go unanswered before the client asks after its backend; unset, no deadline.
    DATABASE_CLIENT_DEADLINE_MS: z.coerce.number().int().positive().optional(),
    // PEM CA cert for the managed Postgres TLS connection; in production the DB client fails fast without it.
    DATABASE_SSL_CA: z.string().optional(),

    // The build Node runs; `APP_MODE` names the config.
    NODE_ENV: z.enum(nodeEnvs).default('development'),
    UNSUBSCRIBE_SECRET: secretString('UNSUBSCRIBE_SECRET').optional(),

    // Both keys enable Web Push; unset, VAPID_SUBJECT is the frontend URL, which web-push refuses on http://localhost.
    VAPID_PUBLIC_KEY: z.string().optional(),
    VAPID_PRIVATE_KEY: z.string().optional(),
    VAPID_SUBJECT: z.string().optional(),

    // The bot's access token for `appConfig.matrix`; unset, system messages go out by email.
    MATRIX_ACCESS_TOKEN: z.string().optional(),

    // One secret or a comma-separated list: the first entry signs, any verifies, and a short entry stops the boot.
    COOKIE_SECRET: z.string().refine((value) => value.split(',').every((entry) => entry.trim().length >= minSecretLength), {
      message: `Every COOKIE_SECRET entry must be at least ${minSecretLength} characters`,
    }),

    // Operator-managed runtime secret; unset, sys-admin routes stay off until an operator sets the allowlist.
    SYSTEM_ADMIN_IP_ALLOWLIST: z
      .union([
        z.literal('off'),
        z.literal('*'),
        z.string().regex(/^(\d{1,3}\.){3}\d{1,3}(,(\d{1,3}\.){3}\d{1,3})*$/, 'Must be comma-separated IPv4 addresses'),
      ])
      .default('off'),

    ADMIN_EMAIL: z.email().optional(),

    // The seeded admin's factors in development, as `pnpm --filter backend admin-factors:export` prints them: the
    // passkeys as comma-separated `<credential id>:<public key>` pairs, both base64url, and the authenticator app's secret.
    DEV_ADMIN_PASSKEYS: z
      .string()
      .regex(/^[\w-]+:[\w-]+(,[\w-]+:[\w-]+)*$/, 'Must be comma-separated <credential id>:<public key> pairs')
      .optional(),
    DEV_ADMIN_TOTP_SECRET: z
      .string()
      .regex(/^[A-Z2-7]+=*$/, 'Must be a Base32 secret')
      .optional(),

    TUNNEL_AUTH_TOKEN: z.string().optional(),

    SEND_ALL_TO_EMAIL: z.string().optional(),
    BREVO_API_KEY: z.string().optional(),

    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    MICROSOFT_TENANT_ID: z.string().optional(),
    MICROSOFT_CLIENT_ID: z.string().optional(),
    MICROSOFT_CLIENT_SECRET: z.string().optional(),
    ...federationSecrets,

    TRANSLOADIT_KEY: z.string().optional(),
    TRANSLOADIT_SECRET: z.string().optional(),

    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_ACCESS_KEY_SECRET: z.string().optional(),

    // The OTel exporters read these from the environment themselves, the per-signal variables too.
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(),
    OTEL_EXPORTER_OTLP_HEADERS: z.string().optional(),
    // Where the jobs service posts the app's counts and the bearer key it sends, both or neither.
    APP_COUNTS_URL: appConfig.isLocal ? z.url({ protocol: /^https?$/ }).optional() : z.url({ protocol: /^https$/ }).optional(),
    APP_COUNTS_KEY: secretString('APP_COUNTS_KEY', 32).optional(),

    // Key material for the Ed25519 key that signs Yjs editor tokens; the relay holds only the public half.
    YJS_TOKEN_PRIVATE_KEY: secretString('YJS_TOKEN_PRIVATE_KEY', 32).optional(),
    // Authenticates the Yjs relay on the internal listener's materialize route; it never signs a token.
    YJS_RELAY_SECRET: secretString('YJS_RELAY_SECRET').optional(),
    CDC_SECRET: secretString('CDC_SECRET').optional(),
    DATA_HASH_SECRET: secretString('DATA_HASH_SECRET').optional(),
    DATA_ENCRYPTION_KEY: secretString('DATA_ENCRYPTION_KEY', 32),

    // GeoIP: a GEOIP_SOURCE_URL of 'off' disables the refresh, empty means the geoip/ prefix of the public bucket.
    GEOIP_COUNTRY_DB_PATH: z.string().default('./geoip/dbip-country-lite.mmdb'),
    GEOIP_ASN_DB_PATH: z.string().default('./geoip/dbip-asn-lite.mmdb'),
    GEOIP_SOURCE_URL: z.string().optional(),
    GEOIP_DEV_SAMPLE_IP: z.string().default('193.0.6.139'),

    SCW_AI_API_KEY: z.string().optional(),

    SERVICE: z.enum(processServices).default('api'),

    // CDC's replication slot; a test names a slot of its own.
    CDC_SLOT_NAME: z.string().default(defaultCdcSlotName),

    PINO_LOG_LEVEL: z
      .enum([...severityLevels, 'silent'])
      .default(appConfig.mode === 'test' ? 'silent' : appConfig.mode === 'production' ? 'info' : 'debug'),

    // Git SHA baked into the image at build; a checkout without it reports its HEAD commit.
    RELEASE_SHA: z.string().default(checkoutRelease),

    ...appEnvShape,
  })
  .superRefine((values, ctx) => {
    for (const name of missingServiceSecrets(values, appConfig.services)) {
      ctx.addIssue({ code: 'custom', path: [name], message: `${name} is required when SERVICE=${values.SERVICE}` });
    }
    for (const [name, message] of appEnvIssues(values)) ctx.addIssue({ code: 'custom', path: [name], message });
    // An address of the app's counts without its key, or a key without the address.
    if (!values.APP_COUNTS_URL !== !values.APP_COUNTS_KEY) {
      const [missing, set] = values.APP_COUNTS_URL ? ['APP_COUNTS_KEY', 'APP_COUNTS_URL'] : ['APP_COUNTS_URL', 'APP_COUNTS_KEY'];
      ctx.addIssue({ code: 'custom', path: [missing], message: `${missing} is required when ${set} is set: the app's counts take both` });
    }
    for (const name of publishedSecrets()) {
      const message = `${name} equals its public value in .env.example, which tunnel mode refuses: set a fresh value in .env, for example from \`openssl rand -hex 32\``;
      ctx.addIssue({ code: 'custom', path: [name], message });
    }
    const publicKey = matchingYjsPublicKey(values.YJS_TOKEN_PRIVATE_KEY);
    if (publicKey) {
      const message = `YJS_TOKEN_PUBLIC_KEY does not match YJS_TOKEN_PRIVATE_KEY: set YJS_TOKEN_PUBLIC_KEY=${publicKey} in .env`;
      ctx.addIssue({ code: 'custom', path: ['YJS_TOKEN_PUBLIC_KEY'], message });
    }
  });

// biome-ignore lint/style/noProcessEnv: this file IS the env loader.
export const env = parseEnv(envSchema, process.env);

/**
 * A service-bound secret: nothing signs, hashes or compares with a missing key.
 * @throws Error in a process whose service does not receive it.
 */
export function serviceSecret(name: ServiceSecret): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is not configured: SERVICE=${env.SERVICE} does not receive it`);
  return value;
}
