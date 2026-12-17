// review:unreviewed

import '#/lib/tracing';
import { sql } from 'drizzle-orm';
import pc from 'picocolors';
import { type AppServiceConfig, appConfig, isAuthMethodEnabled } from 'shared';
import { setupGracefulShutdown } from 'shared/service/service-lifecycle';
import { registerOpenApiDocs, writeOpenApiCache } from '#/core/openapi-registration';
import { checksAuthoringRules } from '#/core/openapi-validation';
import { baseDb } from '#/db/db';
import '#/lib/i18n';
import process from 'node:process';
import { startGeoipRefresh } from '#/lib/geoip';
import { serveInternal, servePublic } from '#/lib/listeners';
import { getBackendServices, startDaemons } from '#/lib/module';
import { stopPgBoss } from '#/lib/pg-boss';
import { connectSystemRoom } from '#/lib/system-room';
import { otel } from '#/lib/tracing';
import { validateBroughtAlongRoleOpensNothing } from '#/modules/auth/flows/lti/operations/provision-lti-person';
import { sendHeldChangesOnStop } from '#/modules/entities/stream/held-changes';
import { validateLeastRoleAdministersNothing } from '#/permissions/federation-roles';
import { baseApp as app } from '#/routes';
import { timestamp } from '#/utils/console';

otel.start();
void otel.verifyConnection();

if (isAuthMethodEnabled('lti')) validateBroughtAlongRoleOpensNothing();
if (isAuthMethodEnabled('lti') || isAuthMethodEnabled('sso')) validateLeastRoleAdministersNothing();

let server: ReturnType<typeof servePublic> | undefined;
let internalListener: ReturnType<typeof serveInternal> | undefined;
const stops: (() => unknown)[] = [];

const startTunnel = appConfig.mode === 'tunnel' ? (await import('../scripts/start-tunnel')).startTunnel : () => null;

const openApiDoc = registerOpenApiDocs(app);
// The SDK's dev watcher regenerates from the cache this writes.
if (appConfig.isLocal) await writeOpenApiCache(openApiDoc);

const main = async () => {
  const { port, internalPort } = appConfig.services.backend;
  console.info(`${timestamp()} [boot] mode=${appConfig.mode} port=${port}`);
  if (appConfig.mode === 'development' && !checksAuthoringRules) {
    console.info(`${timestamp()} [boot] SKIP_AUTHORING_CHECKS is set: answers go unchecked against route authoring rules`);
  }

  try {
    await baseDb.execute(sql`SELECT 1`);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not connect to PostgreSQL. Is Docker running? Try: pnpm docker\n  Original error: ${msg}`);
  }

  stops.push(startGeoipRefresh(), sendHeldChangesOnStop, await startDaemons('api'));
  // Detached: a slow homeserver never holds the boot.
  void connectSystemRoom();

  // Server-to-server routes (the CDC socket, the Yjs relay) listen apart from the public API.
  internalListener = serveInternal({ port: internalPort });

  server = servePublic({ fetch: app.fetch, port }, async () => {
    // Each API process warns: each serves the relay's materialize route.
    (await import('#/modules/yjs/yjs-materializers')).warnWhenNoYjsMaterializer();
    if (appConfig.singleVM) {
      const { services } = appConfig;
      if (services.cdc.enabled) {
        console.info(`${timestamp()} [boot] singleVM + cdc: this process takes the replication slot once the previous generation releases it`);
        const cdc = await import('cdc');
        stops.push(cdc.stopCdcService);
        // Detached: the replication loop runs until `stopCdcService`.
        void cdc.startCdcService().catch((error) => {
          console.error(`${timestamp()} [boot] in-process CDC service crashed:`, error);
        });
      }
      if (services.yjs.enabled) {
        const yjs = await import('yjs-relay');
        stops.push(yjs.stopYjsRelay);
        await yjs.startYjsRelay();
      }
      // Folded services listen on their own ports (the LB routes each path to the host VM on that port).
      if (services.mcp.enabled) {
        const mcp = await import('#/modules/mcp/mcp-service');
        stops.push(mcp.stopMcpService);
        await mcp.startMcpService();
      }
      if (services.oauth.enabled) {
        const oauth = await import('#/modules/oauth-server/oauth-service');
        stops.push(oauth.stopOauthService);
        await oauth.startOauthService();
      }
      for (const service of getBackendServices()) {
        const { enabled }: AppServiceConfig = services[service.name];
        if (!enabled) continue;
        stops.push(service.stop);
        await service.start();
      }
      // The folded jobs service needs no port: this process's /health carries the jobs component.
      if (services.jobs.enabled) {
        const jobs = await import('#/lib/jobs-service');
        stops.push(jobs.stopJobsService);
        await jobs.startJobsService();
      }
    }

    const tunnelUrl = await startTunnel();

    if (appConfig.asciiArt.length) console.info(appConfig.asciiArt.join('\n'));
    console.info(' ');

    console.info(`${pc.bold(pc.greenBright(appConfig.name))} 
Frontend: ${pc.bold(pc.cyanBright(appConfig.frontendUrl))} 
Backend: ${pc.bold(pc.cyanBright(appConfig.apiUrl))} 
Tunnel: ${pc.bold(pc.magentaBright(tunnelUrl || '-'))}`);

    console.info(' ');
  });
};

setupGracefulShutdown({
  name: 'api',
  otel,
  cleanup: async () => {
    // Side by side: a slow drain never takes the job queue's grace period.
    await Promise.all([...stops.map((stop) => stop()), stopPgBoss()]);
    server?.close();
    internalListener?.close();
  },
  log: (msg) => process.stderr.write(`[api] ${msg}\n`),
});

main().catch((error) => {
  process.stderr.write(`[boot] Failed to start server: ${error instanceof Error ? error.stack : error}\n`);
  setTimeout(() => process.exit(1), 500);
});
