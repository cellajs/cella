// review status:unreviewed

import { execFile, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv, promisify } from 'node:util';
import { yjsTokenPublicKey } from 'shared/documents/yjs-token';
import { describe, expect, it } from 'vitest';

const backendDir = fileURLToPath(new URL('..', import.meta.url));

/** Secrets every mode reads, with valid values. */
const common = {
  DATABASE_URL: 'postgres://runtime:secret@localhost:5432/app',
  COOKIE_SECRET: 'test-cookie-secret-for-unit-tests',
  DATA_ENCRYPTION_KEY: 'test-data-encryption-key-minimum-32-chars',
};

/** The mode-bound secrets, each with a valid value. */
const modeBound = {
  CDC_SECRET: 'test-cdc-secret-min16chars',
  YJS_TOKEN_PRIVATE_KEY: 'test-yjs-token-key-material-min-32-chars',
  YJS_RELAY_SECRET: 'test-yjs-relay-secret-min16',
  UNSUBSCRIBE_SECRET: 'test-unsubscribe-secret',
  DATA_HASH_SECRET: 'test-data-hash-secret-min16',
  ADMIN_EMAIL: 'admin@example.com',
};

/** Loads env.ts in a fresh process, as a deployed container does; `VITEST` keeps a developer's env file out of it. */
function loadEnv(vars: Record<string, string>) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', "await import('./src/env.ts')"], {
    cwd: backendDir,
    env: { PATH: process.env.PATH ?? '', NODE_ENV: 'test', VITEST: 'true', ...vars },
    encoding: 'utf8',
    timeout: 20_000,
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/** A VM receives only its service's secrets: an env schema that requires more fails that service's boot. */
describe('env schema per process mode', () => {
  it('must not require the Yjs signing key, the relay, CDC or unsubscribe secrets to boot the authorization server', () => {
    // The authorization server does read `DATA_HASH_SECRET`: it counts client metadata fetches per IP pseudonym.
    const { status, output } = loadEnv({ SERVICE: 'oauth', ...common, DATA_HASH_SECRET: modeBound.DATA_HASH_SECRET });
    expect(output).not.toContain('Invalid environment variables');
    expect(status).toBe(0);
  });

  it('must not require the Yjs signing key, the relay or CDC secret to boot the MCP server', () => {
    const { status, output } = loadEnv({
      SERVICE: 'mcp',
      ...common,
      UNSUBSCRIBE_SECRET: modeBound.UNSUBSCRIBE_SECRET,
      DATA_HASH_SECRET: modeBound.DATA_HASH_SECRET,
    });
    expect(output).not.toContain('Invalid environment variables');
    expect(status).toBe(0);
  });

  it('must not boot the API without the key that signs Yjs tokens (positive control)', () => {
    const { YJS_TOKEN_PRIVATE_KEY: _, ...withoutSigningKey } = modeBound;
    const refused = loadEnv({ SERVICE: 'api', ...common, ...withoutSigningKey });
    expect(refused.status).not.toBe(0);
    expect(refused.output).toContain('YJS_TOKEN_PRIVATE_KEY');

    expect(loadEnv({ SERVICE: 'api', ...common, ...modeBound }).status).toBe(0);
  });
});

const tsx = path.join(backendDir, 'node_modules/.bin/tsx');

// Built at run time: stand-ins for generated secrets.
const strong = () => randomBytes(24).toString('base64url');

const boot = async (mode: 'production' | 'development' | 'tunnel', overrides: Record<string, string>) => {
  // A tunnel is a development build in another config mode.
  const nodeEnv = mode === 'tunnel' ? 'development' : mode;
  const env = { ...process.env, NODE_ENV: nodeEnv, APP_MODE: mode, COOKIE_SECRET: strong(), UNSUBSCRIBE_SECRET: strong(), ...overrides };
  try {
    const script = "import('./src/env.ts').then(() => console.info('env loaded'))";
    const { stdout } = await promisify(execFile)(tsx, ['-e', script], { cwd: backendDir, env });
    return { loaded: stdout.includes('env loaded'), output: stdout };
  } catch (error) {
    const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
    return { loaded: false, output: `${stdout}${stderr}` };
  }
};

/** A blank or short `COOKIE_SECRET` entry stops the boot and never becomes a signing key. */
describe('secret env validation', () => {
  it('must not boot with an empty or short cookie secret entry', async () => {
    const refused = await Promise.all(
      [',', ' ', `${strong()},`, `${strong()}, ,${strong()}`, 'short-secret', `${strong()},short-secret`].map((COOKIE_SECRET) =>
        boot('production', { COOKIE_SECRET }),
      ),
    );

    for (const { loaded, output } of refused) {
      expect(loaded).toBe(false);
      expect(output).toContain('COOKIE_SECRET');
    }
  });

  it('must not boot with a short unsubscribe secret', async () => {
    const { loaded, output } = await boot('production', { UNSUBSCRIBE_SECRET: 'short-secret' });

    expect(loaded).toBe(false);
    expect(output).toContain('UNSUBSCRIBE_SECRET');
    // A refused value never reaches the log.
    expect(output).not.toContain('short-secret');
  });

  it('boots with a rotated cookie secret list, and in development on the example values (positive control)', async () => {
    const [rotated, development, blankInDevelopment] = await Promise.all([
      boot('production', { COOKIE_SECRET: `${strong()},${strong()}` }),
      boot('development', { COOKIE_SECRET: example.COOKIE_SECRET ?? '', UNSUBSCRIBE_SECRET: example.UNSUBSCRIBE_SECRET ?? '' }),
      boot('development', { COOKIE_SECRET: `${example.COOKIE_SECRET},` }),
    ]);

    expect(rotated.loaded, rotated.output).toBe(true);
    expect(development.loaded, development.output).toBe(true);
    // An empty entry is refused in every mode.
    expect(blankInDevelopment.loaded).toBe(false);
  });
});

/** The names tunnel mode refuses at their example value. */
const secretNames = [
  'COOKIE_SECRET',
  'UNSUBSCRIBE_SECRET',
  'YJS_TOKEN_PRIVATE_KEY',
  'CDC_SECRET',
  'YJS_RELAY_SECRET',
  'DATA_HASH_SECRET',
  'DATA_ENCRYPTION_KEY',
] as const;

const example = parseEnv(readFileSync(path.join(backendDir, '..', '.env.example'), 'utf8'));
const exampleSecrets = Object.fromEntries(secretNames.map((name) => [name, example[name] ?? '']));
const examplePublicKey = example.YJS_TOKEN_PUBLIC_KEY ?? '';
const freshSecrets = () => {
  const privateKey = strong();
  const secrets = Object.fromEntries(secretNames.map((name) => [name, strong()]));
  return { ...secrets, YJS_TOKEN_PRIVATE_KEY: privateKey, YJS_TOKEN_PUBLIC_KEY: yjsTokenPublicKey(privateKey) };
};

/** The example values are public: a tunnel stack booted with one lets a stranger forge what that secret signs. */
describe('published secrets', () => {
  it.each(secretNames)('must not boot in tunnel mode with a secret equal to its .env.example value: %s', async (name) => {
    const { loaded, output } = await boot('tunnel', { ...freshSecrets(), [name]: exampleSecrets[name] });

    expect(loaded).toBe(false);
    expect(output).toContain(`${name} equals its public value in .env.example`);
  });

  it('must not boot in tunnel mode while the Yjs relay verifies with the published key', async () => {
    const fresh = freshSecrets();
    const { loaded, output } = await boot('tunnel', { ...fresh, YJS_TOKEN_PUBLIC_KEY: examplePublicKey });

    expect(loaded).toBe(false);
    expect(output).toContain(`set YJS_TOKEN_PUBLIC_KEY=${fresh.YJS_TOKEN_PUBLIC_KEY}`);
  });

  it('boots in development on the example values (positive control)', async () => {
    const { loaded, output } = await boot('development', { ...exampleSecrets, YJS_TOKEN_PUBLIC_KEY: examplePublicKey });
    expect(loaded, output).toBe(true);
  });

  it('boots in tunnel mode with fresh values (positive control)', async () => {
    const { loaded, output } = await boot('tunnel', freshSecrets());
    expect(loaded, output).toBe(true);
  });
});
