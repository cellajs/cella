// review:unreviewed

import { AsyncLocalStorage } from 'node:async_hooks';
import type { Context } from 'hono';
import { appConfig, type Severity } from 'shared';
import type { LogMeta } from 'shared/telemetry/pino';
import type { Env, RequestContext } from '#/core/context';
import { baseLog } from '#/lib/pino';
import { benchUuidPrefix } from '#/utils/bench-identity';

const isProduction = appConfig.mode === 'production';

/** Whether traffic comes from a load test (bench); always false in production. */
export const isBenchTraffic = (userId?: string, organizationId?: string): boolean =>
  !isProduction && [userId, organizationId].some((id) => id?.startsWith(benchUuidPrefix));

const requestStorage = new AsyncLocalStorage<Context<Env>>();

/** Binds the request to all code its handler runs, timers included; an event listener runs in the emitter's context. */
export const runWithLogContext = <T>(ctx: RequestContext, fn: () => T): T => requestStorage.run(ctx, fn);

/** The request this code runs in; null in a job, a CDC listener or a detached callback. */
export const ambientRequest = (): Context<Env> | null => requestStorage.getStore() ?? null;

/** The request's ids for a line, and the tenant's kind unless the line's own fields name another organization. */
const extractBase = (ctx: RequestContext | null, meta?: LogMeta) => {
  if (!ctx) return {};
  // Pino leaves undefined values out of the line, so unset ids need no guard.
  const { tenant, user, organizationId, requestId, session } = ctx.var;
  // Either spelling: the export writes a line's `organizationId` as `organization.id`.
  const namesOtherOrganization = (key: string) => !!meta && key in meta && meta[key] !== organizationId;
  const namesNoOtherOrganization = !namesOtherOrganization('organizationId') && !namesOtherOrganization('organization.id');
  return { organizationId, ...(namesNoOtherOrganization && { tenantKind: tenant?.kind }), userId: user?.id, requestId, sessionId: session?.id };
};

const logAt =
  (severity: Severity) =>
  (msg: string, meta?: LogMeta): void => {
    // Read at log time, so ids set by guards after the context middleware are picked up.
    const ctx = ambientRequest();

    const isError = severity === 'error' || severity === 'fatal';
    if (!isError && ctx && isBenchTraffic(ctx.var.user?.id, ctx.var.organizationId)) return;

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
