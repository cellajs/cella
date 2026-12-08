import '#/lib/tracing';
import { sql } from 'drizzle-orm';
import pc from 'picocolors';
import { type AppServiceConfig, appConfig, isStrategyEnabled } from 'shared';
import { setupGracefulShutdown } from 'shared/service/worker-lifecycle';
import { registerOpenApiDocs, writeOpenApiCache } from '#/core/openapi-registration';
import { baseDb } from '#/db/db';
import '#/lib/i18n';
import process from 'node:process';
import { startGeoipRefresh } from '#/lib/geoip';
import { serveApi, serveInternal } from '#/lib/listeners';
import { getBackendWorkers, startDaemons } from '#/lib/module';
import { stopPgBoss } from '#/lib/pg-boss';
import { connectSystemRoom } from '#/lib/system-room';
import { otel } from '#/lib/tracing';
import { validateBroughtAlongRolesOpenNothing } from '#/modules/auth/flows/lti/operations/admit-lti-person';
import { closeChangeBundles } from '#/modules/entities/stream/change-bundles';
import { validateLeastRoleAdministersNothing } from '#/permissions/federation-roles';
import { baseApp as app } from '#/routes';
import { timestamp } from '#/utils/console';

otel.start();
otel.verifyConnection();

if (isStrategyEnabled('lti')) validateBroughtAlongRolesOpenNothing();
if (isStrategyEnabled('lti') || isStrategyEnabled('sso')) validateLeastRoleAdministersNothing();

let server: ReturnType<typeof serveApi> | undefined;
let internalListener: ReturnType<typeof serveInternal> | undefined;
/**
 * Stops what this process starts besides its own two listeners: the GeoIP refresh, the held change frames, the modules'
 * `api` daemons, and under `singleVM` the services it runs.
 */
const stops: (() => unknown)[] = [];

const startTunnel = appConfig.mode === 'tunnel' ? (await import('../scripts/start-tunnel')).startTunnel : () => null;

const openApiDoc = registerOpenApiDocs(app);
// The SDK's dev watcher regenerates from the cache this writes.
if (appConfig.isLocal) await writeOpenApiCache(openApiDoc);

const main = async () => {
  const { port, internalPort } = appConfig.services.backend;
  console.info(`${timestamp()} [startup] mode=${appConfig.mode} port=${port}`);

  try {
    await baseDb.execute(sql`SELECT 1`);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not connect to PostgreSQL. Is Docker running? Try: pnpm docker\n  Original error: ${msg}`);
  }

  stops.push(startGeoipRefresh(), closeChangeBundles, await startDaemons('api'));
  // Detached: the log says whether the system room takes messages, and a slow homeserver never holds the boot.
  void connectSystemRoom();

  // Server-to-server routes (the CDC socket, the Yjs relay) listen apart from the public API.
  internalListener = serveInternal({ port: internalPort });

  server = serveApi({ fetch: app.fetch, port }, async () => {
    // Every API process serves the relay's materialize route, so each one warns.
    (await import('#/modules/yjs/yjs-materializers')).warnWhenNoYjsMaterializer();
    // Single-VM: this API process also runs every enabled service in-process, through each subsystem's own start().
    if (appConfig.singleVM) {
      if (appConfig.services.cdc.enabled) {
        console.info(`${timestamp()} [startup] singleVM + cdc: this process takes the replication slot once the previous generation releases it`);
        const cdc = await import('cdc-worker');
        stops.push(cdc.shutdownCdcWorker);
        // The replication loop runs until that stop, so detach it and log failures to prevent unhandled rejections.
        void cdc.runCdcWorker({ inProcess: true }).catch((error) => {
          console.error(`${timestamp()} [startup] in-process cdc worker crashed:`, error);
        });
      }
      if (appConfig.services.yjs.enabled) {
        const yjs = await import('yjs-worker');
        stops.push(yjs.shutdownYjsWorker);
        await yjs.startYjsWorker({ inProcess: true });
      }
      // Folded workers listen on their own ports (the LB routes each path to the host VM on that port).
      if (appConfig.services.mcp.enabled) {
        const mcp = await import('#/modules/mcp/worker/mcp-worker-entry');
        stops.push(mcp.shutdownMcpWorker);
        await mcp.startMcpWorker({ port: appConfig.services.mcp.port, inProcess: true });
      }
      if (appConfig.services.oauth.enabled) {
        const oauth = await import('#/modules/oauth-server/worker/oauth-worker-entry');
        stops.push(oauth.shutdownOauthWorker);
        await oauth.startOauthWorker({ port: appConfig.services.oauth.port, inProcess: true });
      }
      // The app's own workers, from the modules that declare them.
      for (const worker of getBackendWorkers()) {
        const { enabled, port }: AppServiceConfig = appConfig.services[worker.name];
        if (!enabled) continue;
        stops.push(worker.stop);
        await worker.start({ port, inProcess: true });
      }
      // The folded jobs worker needs no port: this process's /health carries the jobs component.
      if (appConfig.services.jobs.enabled) stops.push(await (await import('#/lib/jobs-worker')).startJobsWorker({ inProcess: true }));
    }

    const tunnelUrl = await startTunnel();

    if (appConfig.asciiArt.length) console.info(appConfig.asciiArt.join('\n'));
    console.info(' ');

    console.info(`${pc.bold(pc.greenBright(appConfig.name))} 
Frontend: ${pc.bold(pc.cyanBright(appConfig.frontendUrl))} 
Backend: ${pc.bold(pc.cyanBright(appConfig.backendUrl))} 
Tunnel: ${pc.bold(pc.magentaBright(tunnelUrl || '-'))}`);

    console.info(' ');
  });
};

setupGracefulShutdown({
  name: 'api',
  cleanup: async () => {
    // Side by side, so a slow drain never takes the job queue's grace period.
    await Promise.all([...stops.map((stop) => stop()), stopPgBoss()]);
    server?.close();
    internalListener?.close();
    await otel.shutdown();
  },
  flush: otel.forceFlush,
  log: (msg) => process.stderr.write(`[api] ${msg}\n`),
});

main().catch((error) => {
  process.stderr.write(`[startup] Failed to start server: ${error instanceof Error ? error.stack : error}\n`);
  setTimeout(() => process.exit(1), 500);
});
