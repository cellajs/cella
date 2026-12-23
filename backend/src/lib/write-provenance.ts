// review:unreviewed

import { AsyncLocalStorage } from 'node:async_hooks';
import { isSpanContextValid, trace } from '@opentelemetry/api';
import type { Context } from 'hono';
import type { Env, RequestContext } from '#/core/context';
import { type IpLookup, lookupIp } from '#/lib/geoip';
import { requestDevice } from '#/lib/request-device';
import type { SourceDetails, WriteProvenance } from '#/modules/activities/activity-messages';
import { getIp } from '#/utils/get-ip';
import { hashIpForUser, hashSubnet } from '#/utils/hash-pii';
import { toSubnet } from '#/utils/ip-subnet';
import { ambientRequest } from '#/utils/logger';

const jobStorage = new AsyncLocalStorage<string>();

/** Runs a job's work as the ambient job `name`: each write it makes records the job as its source. */
export const runAsJob = <T>(name: string, fn: () => T): T => jobStorage.run(name, fn);

const serverWrites = new AsyncLocalStorage<true>();

/** Runs the server's own writes without the request's actor or proof: the activity takes the row's writer column. */
export const runAsServer = <T>(fn: () => T): T => serverWrites.run(true, fn);

/** One GeoIP lookup per request, however many transactions it writes. */
const ipLookups = new WeakMap<Context<Env>, Promise<IpLookup>>();

const activeSpanContext = () => {
  const spanContext = trace.getActiveSpan()?.spanContext();
  return spanContext && isSpanContextValid(spanContext) ? spanContext : undefined;
};

/** A request's source details in the shape its session stores: the IP only hashed, and only with an actor. */
const requestSourceDetails = async (ctx: RequestContext, actorId: string | null): Promise<SourceDetails> => {
  const rawIp = getIp(ctx);
  const lookup = ipLookups.get(ctx) ?? lookupIp(rawIp);
  ipLookups.set(ctx, lookup);
  const { regionCode, asn } = await lookup;
  const subnet = rawIp ? toSubnet(rawIp) : null;
  const { browser, os } = requestDevice(ctx);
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
 * The provenance of the ambient request or job, null outside both.
 * @param actorOverride - Actor id to record when the request has not authenticated one yet (e.g. sign-in).
 */
export const currentWriteProvenance = async (actorOverride?: string): Promise<WriteProvenance | null> => {
  const ctx = ambientRequest();
  if (ctx) {
    const { actor, requestId } = ctx.var;
    const serverWrite = serverWrites.getStore() === true;
    const proof = serverWrite ? undefined : ctx.var.proof;
    // With no actor, e.g. on a route no guard proves, the activity takes the row's writer column.
    const actorId = serverWrite ? (actorOverride ?? null) : (actorOverride ?? actor?.id ?? null);
    const span = activeSpanContext();
    return {
      source: 'request',
      actorId,
      proofType: proof?.type ?? null,
      proofId: proof?.id ?? null,
      requestId: requestId ?? null,
      traceId: span?.traceId ?? null,
      // The named event CDC sends a monitor splits by the operation and links to the span.
      sourceDetails: { ...(await requestSourceDetails(ctx, actorId)), operationId: ctx.var.operationId, spanId: span?.spanId },
    };
  }
  const job = jobStorage.getStore();
  if (!job) return null;
  const span = activeSpanContext();
  return {
    source: 'job',
    actorId: actorOverride ?? null,
    proofType: null,
    proofId: null,
    requestId: null,
    traceId: span?.traceId ?? null,
    sourceDetails: { job, spanId: span?.spanId },
  };
};

/**
 * The JSON text of the provenance a write transaction emits.
 * @returns Null outside a request and a job: the transaction emits nothing and CDC records `source: 'none'`.
 */
export const writeProvenanceMessage = async (): Promise<string | null> => {
  const provenance = await currentWriteProvenance();
  return provenance && JSON.stringify(provenance);
};
