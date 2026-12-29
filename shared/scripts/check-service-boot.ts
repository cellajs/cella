// review:reviewed by:flipvanhaaren (2026-12-12, 3d023acf)

import { type ChildProcess, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { type AddressInfo, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { type ProcessService, processServices } from '../../backend/src/env-service-secrets.ts';
import { localDatabasePort, localDatabaseUrl } from '../src/local-database.ts';

const repoRoot = join(import.meta.dirname, '..', '..');

interface PgClient {
  connect: () => Promise<void>;
  query: (text: string) => Promise<unknown>;
  end: () => Promise<void>;
}
const { Client } = createRequire(join(repoRoot, 'backend/package.json'))('pg') as {
  Client: new (config: { connectionString: string }) => PgClient;
};

/** Every service starts from the example env: a developer's own keys and endpoints stay out. */
const exampleEnv = parseEnv(readFileSync(join(repoRoot, '.env.example'), 'utf8'));

const dbPort = localDatabasePort('test');
const database = 'service_boot_check';

// The ports `pnpm dev` would use in this checkout. A bundle cannot tell a worktree apart: it gets `DEV_PORT_OFFSET`.
process.env.NODE_ENV = 'development';
process.env.APP_MODE = 'development';
const { appConfig } = await import('../src/config-builder/app-config.ts');
const backendServices = processServices.filter((name): name is Exclude<ProcessService, 'api' | 'migrate'> => name !== 'api' && name !== 'migrate');
const ports = {
  api: appConfig.services.backend.port,
  internal: appConfig.services.backend.internalPort,
  cdcHealth: appConfig.services.cdc.port,
  yjs: appConfig.services.yjs.port,
  ...Object.fromEntries(backendServices.map((name) => [name, appConfig.services[name].port])),
};

/** The parts read of an OTLP traces export. */
interface TracesExport {
  resourceSpans: {
    resource: { attributes: { key: string; value: { stringValue?: string } }[] };
    scopeSpans: { scope: { name: string } }[];
  }[];
}

/** `<service.name> <instrumentation scope>` of every span the services exported. */
const exportedScopes = new Set<string>();

/** Stands in for a monitor: it accepts every OTLP export and reads the traces alone. */
const receiver = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on('data', (chunk: Buffer) => chunks.push(chunk));
  request.on('end', () => {
    response.setHeader('Content-Type', 'application/json').end('{}');
    if (request.url !== '/v1/traces') return;
    const { resourceSpans } = JSON.parse(gunzipSync(Buffer.concat(chunks)).toString()) as TracesExport;
    for (const { resource, scopeSpans } of resourceSpans) {
      const service = resource.attributes.find(({ key }) => key === 'service.name')?.value.stringValue;
      for (const { scope } of scopeSpans) exportedScopes.add(`${service} ${scope.name}`);
    }
  });
});
await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));

const serviceEnv: NodeJS.ProcessEnv = {
  ...process.env,
  ...exampleEnv,
  NODE_ENV: 'development',
  APP_MODE: 'development',
  DEV_PORT_OFFSET: String(appConfig.devPortOffset),
  DATABASE_URL: localDatabaseUrl('test', 'runtime_role', database),
  DATABASE_ADMIN_URL: localDatabaseUrl('test', 'postgres', database),
  DATABASE_CDC_URL: localDatabaseUrl('test', 'admin_role', database),
  DATABASE_YJS_URL: localDatabaseUrl('test', 'yjs_role', database),
  GEOIP_SOURCE_URL: 'off',
  BACKEND_INTERNAL_URL: `http://localhost:${ports.internal}`,
  OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`,
};

/** What each production image holds: the Dockerfile's `backend`, `cdc` and `yjs` stages. */
const images = {
  backend: { copy: ['backend/dist', 'backend/package.json'], link: ['backend/drizzle'] },
  cdc: { copy: ['cdc/dist', 'cdc/package.json'], link: [] },
  yjs: { copy: ['yjs/dist', 'yjs/package.json'], link: [] },
};
const stagingRoots: string[] = [];

/** Lays out the image's files outside the repo and its node_modules; returns the workspace folder. */
const stage = (workspace: keyof typeof images) => {
  const root = mkdtempSync(join(tmpdir(), `boot-check-${workspace}-`));
  stagingRoots.push(root);
  const place = (path: string, put: (target: string) => void) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    put(join(root, path));
  };
  for (const path of images[workspace].copy) place(path, (target) => cpSync(join(repoRoot, path), target, { recursive: true }));
  for (const path of images[workspace].link) place(path, (target) => symlinkSync(join(repoRoot, path), target));
  const { dependencies = {} } = JSON.parse(readFileSync(join(repoRoot, workspace, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  for (const name of Object.keys(dependencies))
    place(`${workspace}/node_modules/${name}`, (target) => symlinkSync(realpathSync(join(repoRoot, workspace, 'node_modules', name)), target));
  return join(root, workspace);
};

/** A service as its image starts it: the Dockerfile's `CMD`, from the workspace folder. */
interface Service {
  name: string;
  cwd: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
}

const output = new Map<string, string[]>();
const running = new Set<ChildProcess>();

const start = (service: Service) => {
  const lines: string[] = [];
  output.set(service.name, lines);
  // Spawns the node binary itself: no version manager's shim stands between a signal and the service.
  const child = spawn(process.execPath, service.args, {
    cwd: service.cwd,
    env: { ...serviceEnv, ...service.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const collect = (chunk: Buffer) => lines.push(...chunk.toString().split('\n').filter(Boolean));
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  running.add(child);
  child.on('exit', () => running.delete(child));
  return child;
};

const exited = (child: ChildProcess, name: string, timeoutMs: number) =>
  new Promise<number | null>((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode);
    const timer = setTimeout(() => reject(new Error(`${name} did not exit within ${timeoutMs / 1000} s`)), timeoutMs);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

const run = async (service: Service, timeoutMs: number) => {
  const code = await exited(start(service), service.name, timeoutMs);
  if (code !== 0) throw new Error(`${service.name} exited with code ${code}`);
  console.info(`✓ ${service.name} exited 0`);
};

const healthy = async (child: ChildProcess, name: string, port: number, timeoutMs = 60_000) => {
  const deadline = Date.now() + timeoutMs;
  let last = 'no response';
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error(`${name} exited (${child.exitCode ?? child.signalCode}) before /health responded on port ${port}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
      if (response.status === 204) {
        console.info(`✓ ${name} /health 204 on port ${port}`);
        return;
      }
      last = `status ${response.status}`;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${name} /health on port ${port} did not return 204 within ${timeoutMs / 1000} s (${last})`);
};

/** Waits for a query span of the service: none arrives when its bundle runs a `pg` that tracing never patched. */
const tracesQueries = async (name: string, timeoutMs = 15_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (exportedScopes.has(`${appConfig.slug}-${name} @opentelemetry/instrumentation-pg`)) {
      console.info(`✓ ${name} exports its query spans`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${name} exported no query span within ${timeoutMs / 1000} s: check that backend/src/lib/tracing.ts patches its \`pg\``);
};

/** Adds a job to the scratch database's job store, where the running jobs service picks it up. */
const enqueueJob = async (name: string) => {
  const client = new Client({ connectionString: localDatabaseUrl('test', 'postgres', database) });
  await client.connect();
  try {
    await client.query(`INSERT INTO pgboss.job (name) VALUES ('${name}')`);
  } finally {
    await client.end();
  }
};

const stop = async (child: ChildProcess, name: string) => {
  child.kill('SIGTERM');
  const code = await exited(child, name, 20_000);
  if (code !== 0) throw new Error(`${name} exited with code ${code} after SIGTERM`);
  console.info(`✓ ${name} stopped on SIGTERM, exit 0`);
};

const portTaken = (port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });

/** Drops the scratch database and its CDC replication slot; recreates the database when `fresh`. */
const resetDatabase = async (fresh: boolean) => {
  const client = new Client({ connectionString: localDatabaseUrl('test', 'postgres') });
  await client.connect().catch((error) => {
    throw new Error(`No test database server on port ${dbPort} (pnpm docker:test starts it): ${error instanceof Error ? error.message : error}`);
  });
  const slots = `FROM pg_replication_slots WHERE database = '${database}'`;
  try {
    // A slot stays active for a moment after its service is killed.
    for (let attempt = 1; ; attempt++) {
      try {
        await client.query(`SELECT pg_terminate_backend(active_pid) ${slots} AND active`);
        await client.query(`SELECT pg_drop_replication_slot(slot_name) ${slots}`);
        break;
      } catch (error) {
        if (attempt === 10) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    await client.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    if (fresh) await client.query(`CREATE DATABASE ${database}`);
  } finally {
    await client.end();
  }
};

let failure: unknown;
try {
  const bundles = ['backend/dist/main.js', 'cdc/dist/main.js', 'yjs/dist/main.js'];
  const missing = bundles.filter((file) => !existsSync(join(repoRoot, file)));
  if (missing.length) throw new Error(`Not built: ${missing.join(', ')}. Run \`pnpm build\` first.`);
  const taken: number[] = [];
  for (const port of Object.values(ports)) if (await portTaken(port)) taken.push(port);
  if (taken.length) throw new Error(`Port ${taken.join(', ')} is in use: stop that stack, or set DEV_PORT_OFFSET to move these.`);

  const backend = stage('backend');
  const api: Service = { name: 'api', cwd: backend, args: ['dist/main.js'] };
  const cdc: Service = { name: 'cdc', cwd: stage('cdc'), args: ['dist/main.js'] };
  const yjs: Service = { name: 'yjs', cwd: stage('yjs'), args: ['dist/main.js'] };

  await resetDatabase(true);
  await run({ ...api, name: 'migrate', env: { SERVICE: 'migrate' } }, 180_000);

  const apiProcess = start(api);
  await healthy(apiProcess, 'api', ports.api);
  await healthy(apiProcess, 'api internal', ports.internal);
  const cdcProcess = start(cdc);
  await healthy(cdcProcess, 'cdc', ports.cdcHealth);
  // With yjs off in the config, the bundle loads and exits 0 with no /health to serve.
  const yjsProcess = appConfig.services.yjs.enabled === false ? undefined : start(yjs);
  if (yjsProcess) await healthy(yjsProcess, 'yjs', ports.yjs);
  else await run(yjs, 60_000);
  // A backend service that is off in the config has to load and exit 0.
  const backendServiceProcesses: [ChildProcess | undefined, string][] = [];
  for (const name of backendServices) {
    const service: Service = { ...api, name, env: { SERVICE: name } };
    const child = appConfig.services[name].enabled === false ? undefined : start(service);
    if (child) await healthy(child, name, appConfig.services[name].port);
    else await run(service, 60_000);
    backendServiceProcesses.push([child, name]);
  }

  // A query makes a span only inside another: the API's health check runs one in its request's, a job in its own.
  await fetch(`http://127.0.0.1:${ports.api}/health?depth=full`, { signal: AbortSignal.timeout(10_000) });
  await tracesQueries('api');
  if (appConfig.services.jobs.enabled) {
    await enqueueJob('tenants-removal');
    await tracesQueries('jobs');
  }

  // Catches a service that serves /health and then crashes, e.g. on a missing module it loads late.
  await new Promise((resolve) => setTimeout(resolve, 3000));
  for (const [child, name] of [[apiProcess, 'api'], [cdcProcess, 'cdc'], [yjsProcess, 'yjs'], ...backendServiceProcesses] as const)
    if (child && (child.exitCode !== null || child.signalCode !== null))
      throw new Error(`${name} exited (${child.exitCode ?? child.signalCode}) after serving /health`);

  for (const [child, name] of backendServiceProcesses.reverse()) if (child) await stop(child, name);
  if (yjsProcess) await stop(yjsProcess, 'yjs');
  await stop(cdcProcess, 'cdc');
  await stop(apiProcess, 'api');
} catch (error) {
  failure = error;
} finally {
  for (const child of running) child.kill('SIGKILL');
  receiver.close();
  receiver.closeAllConnections();
  for (const root of stagingRoots) rmSync(root, { recursive: true, force: true });
  await resetDatabase(false).catch((error) => console.error(`Could not drop the scratch database ${database}:`, error));
}

if (failure) {
  for (const [name, lines] of output) {
    console.error(`\n--- ${name} (last 80 lines) ---`);
    console.error(lines.slice(-80).join('\n'));
  }
  console.error(`\n✗ ${failure instanceof Error ? failure.message : String(failure)}`);
  process.exit(1);
}
console.info('\nThe built services boot, serve /health, export their query spans and stop cleanly.');
