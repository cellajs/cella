import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context } from 'hono';
import { appConfig, type Severity } from 'shared';
import type { LogMeta } from 'shared/telemetry/pino';
import type { Env } from '#/core/context';
import { baseLog } from '#/lib/pino';
import { benchTenantId, benchUuidPrefix } from '#/utils/bench-identity';

const isProduction = appConfig.mode === 'production';

/** Check if traffic originates from bench/load testing (dev only). */
export const isBenchTraffic = (userId?: string, tenantId?: string): boolean =>
  !isProduction && (tenantId === benchTenantId || userId?.startsWith(benchUuidPrefix) === true);

const requestStorage = new AsyncLocalStorage<Context<Env>>();

/**
 * Binds the request to everything its handler runs, installed per request by the global middleware chain: the log
 * facade reads its ids, `ambientRequest` the request itself. Promises and timers the request starts keep it; an event
 * listener runs in the context of the code that emits.
 */
export const runWithLogContext = <T>(ctx: Context<Env>, fn: () => T): T => requestStorage.run(ctx, fn);

/** The request this code runs in; null in a job, a CDC listener or a detached callback. */
export const ambientRequest = (): Context<Env> | null => requestStorage.getStore() ?? null;

/** The request's ids for a line, and the tenant's kind beside its id unless the line's own fields name another tenant. */
const extractBase = (ctx: Context<Env> | null, meta?: LogMeta) => {
  if (!ctx) return {};
  // Pino leaves undefined values out of the line, so unset ids need no guard.
  const { tenantId, tenant, user, organizationId, requestId, session } = ctx.var;
  // Either spelling: the export names a line's `tenantId` as `tenant.id`.
  const namesOtherTenant = (key: string) => !!meta && key in meta && meta[key] !== tenantId;
  const ownTenant = !namesOtherTenant('tenantId') && !namesOtherTenant('tenant.id');
  return { tenantId, ...(ownTenant && { tenantKind: tenant?.kind }), userId: user?.id, organizationId, requestId, sessionId: session?.id };
};

const logAt =
  (severity: Severity) =>
  (msg: string, meta?: LogMeta): void => {
    // Read at log time, so ids set by guards after the context middleware are picked up.
    const ctx = ambientRequest();

    // Always log errors; for everything else, suppress bench traffic.
    const isError = severity === 'error' || severity === 'fatal';
    if (!isError && ctx && isBenchTraffic(ctx.var.user?.id, ctx.var.tenantId)) return;

    baseLog[severity](msg, { ...extractBase(ctx, meta), ...meta });
  };

/** Log facade: `log.warn('msg', { err, ...meta })`, binding ids from the ambient request. */
export const log = {
  trace: logAt('trace'),
  debug: logAt('debug'),
  info: logAt('info'),
  warn: logAt('warn'),
  error: logAt('error'),
  fatal: logAt('fatal'),
};
