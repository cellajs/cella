import { AsyncLocalStorage } from 'node:async_hooks';
import { isSpanContextValid, trace } from '@opentelemetry/api';
import type { Context } from 'hono';
import type { Env } from '#/core/context';
import { deviceInfo } from '#/lib/device-info';
import { lookupIp } from '#/lib/geoip';
import type { ActivityContext, WriteContext } from '#/modules/activities/activity-messages';
import { getIp } from '#/utils/get-ip';
import { hashIpForUser, hashSubnet } from '#/utils/hash-pii';
import { toSubnet } from '#/utils/ip-subnet';
import { ambientRequest } from '#/utils/logger';

const jobStorage = new AsyncLocalStorage<string>();

/** Runs a job's work as the ambient job `name`: each write it makes records the job as its source. */
export const runAsJob = <T>(name: string, fn: () => T): T => jobStorage.run(name, fn);

const serverWrites = new AsyncLocalStorage<true>();

/**
 * Runs writes the server makes on its own account inside a request, such as settling outside work the caller only
 * asked about: their context names the request but no actor or proof. The row's writer column then stands, null for a
 * server write, and the fan-out tells the row's creator as it would after a webhook.
 */
export const runAsServer = <T>(fn: () => T): T => serverWrites.run(true, fn);

/** One GeoIP lookup per request, however many transactions it writes. */
const ipLookups = new WeakMap<Context<Env>, ReturnType<typeof lookupIp>>();

const activeTraceId = (): string | null => {
  const spanContext = trace.getActiveSpan()?.spanContext();
  return spanContext && isSpanContextValid(spanContext) ? spanContext.traceId : null;
};

/** Where a request came from, as its session stores it: the IP hashed with the actor's salt, and only with an actor. */
const requestOrigin = async (ctx: Context<Env>, actorId: string | null): Promise<ActivityContext> => {
  const rawIp = getIp(ctx);
  const lookup = ipLookups.get(ctx) ?? lookupIp(rawIp);
  ipLookups.set(ctx, lookup);
  const { regionCode, asn } = await lookup;
  const subnet = rawIp ? toSubnet(rawIp) : null;
  const { browser, os } = deviceInfo(ctx);
  return {
    ipHash: rawIp && actorId ? hashIpForUser(rawIp, actorId) : undefined,
    ipSubnetHash: subnet ? hashSubnet(subnet) : undefined,
    country: regionCode ?? undefined,
    asn: asn ?? undefined,
    browser: browser ?? undefined,
    os: os ?? undefined,
  };
};

/**
 * The context of the ambient request or job, null outside both.
 * @param actorOverride - The actor to name where the request proves none yet, such as a sign-in's user.
 */
export const currentWriteContext = async (actorOverride?: string): Promise<WriteContext | null> => {
  const ctx = ambientRequest();
  if (ctx) {
    const { actor, requestId } = ctx.var;
    const serverWrite = serverWrites.getStore() === true;
    const proof = serverWrite ? undefined : ctx.var.proof;
    // A route no guard proves, such as a sign-in, has no actor: the row's writer then stands.
    const actorId = serverWrite ? (actorOverride ?? null) : (actorOverride ?? actor?.id ?? null);
    return {
      source: 'request',
      actorId,
      proofType: proof?.type ?? null,
      proofId: proof?.id ?? null,
      requestId: requestId ?? null,
      traceId: activeTraceId(),
      context: await requestOrigin(ctx, actorId),
    };
  }
  const job = jobStorage.getStore();
  if (!job) return null;
  return {
    source: 'job',
    actorId: actorOverride ?? null,
    proofType: null,
    proofId: null,
    requestId: null,
    traceId: activeTraceId(),
    context: { job },
  };
};

/**
 * The JSON text of the context a write transaction emits: who wrote, with which proof, in which request or job.
 * @returns Null outside a request and a job: the transaction emits nothing and the CDC worker records `source: 'none'`.
 */
export const writeContextMessage = async (): Promise<string | null> => {
  const context = await currentWriteContext();
  return context && JSON.stringify(context);
};
