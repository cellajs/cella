// review:unreviewed

import type { RateLimiterDrizzle, RateLimiterMemory } from 'rate-limiter-flexible';
import type { GenRateLimitPolicy } from 'sdk/docs-types';
import type { RequestContext } from '#/core/context';
import type { ErrorKey } from '#/core/error';
import type { XMiddlewareHandler } from '#/core/openapi-extensions';
import type { SecurityEventType } from '#/modules/activities/security-event-types';

export type RateLimitMode = 'limit' | 'success' | 'fail' | 'failseries';
/** Who a limiter counts; `actorId`, a signed-in user or service account, is set by a guard. */
export type RateLimitIdentifier = 'ip' | 'email' | 'actorId' | 'tenantId';
/** One limiter key part: an identifier, or a chain where the first available one wins; an unresolved chain answers 400. */
export type RateLimitKeyPart = RateLimitIdentifier | RateLimitIdentifier[];
export type Identifiers = Record<RateLimitIdentifier, string | null>;

/** `duration` and `blockDuration` are in seconds; a zero `blockDuration` blocks for the whole window. */
export interface BucketLimits {
  points: number;
  duration: number;
  blockDuration: number;
}

export type LimiterStore = RateLimiterDrizzle | RateLimiterMemory;

/** A bucket a limiter counts in. */
interface Bucket {
  store: LimiterStore;
  limits: BucketLimits;
}

/** How a handler's answer settles a reserved attempt. */
export type Outcome = 'fail' | 'success' | 'other';

/** A bucket attempts are reserved in before the work runs; `counts` is the outcome it keeps an attempt for. */
export interface Tier extends Bucket {
  counts: 'fail' | 'success';
  resetsOnSuccess: boolean;
}

interface LimiterStatusLists {
  successStatusCodes?: number[];
  failStatusCodes?: number[];
}

type OutcomeLimits = Partial<BucketLimits> & LimiterStatusLists;

/** A limiter in the API docs: `duration` and `blockDuration` in seconds; a tenant budget shows its ceiling. */
export type RateLimitPolicy = GenRateLimitPolicy;

/** A route limiter; `keyPrefix` (`<key>_<mode>`) starts the limiter keys of its rows. */
export interface RateLimiterHandler extends XMiddlewareHandler {
  keyPrefix: string;
  buckets: Bucket[];
}

interface LimiterBaseOpts {
  /** Function name override for OpenAPI documentation (defaults to `${key}Limiter`) */
  functionName?: string;
  /** Short human-readable label for OpenAPI documentation */
  name?: string;
  /** The error type a refusal answers with, so a client can say what to do meanwhile. Default: `too_many_requests`. */
  refusalType?: ErrorKey;
  /** True for a request the budget does not guard against: it passes, neither counted nor refused. */
  exempt?: (ctx: RequestContext, identifiers: Identifiers) => boolean | Promise<boolean>;
  /** Description for OpenAPI documentation */
  description?: string;
}

/** Options of `limit`, which counts every request and refuses until its window ends, with no block. */
export interface BudgetOpts extends LimiterBaseOpts {
  limits?: Partial<Pick<BucketLimits, 'points' | 'duration'>>;
  getConsumePoints?: (ctx: RequestContext) => number | Promise<number>;
  /** Tenant budget clamped to the static `limits.points` ceiling; null means no tenant limit and uses that ceiling. */
  getPointsBudget?: (ctx: RequestContext) => number | null;
  /** For a `limit` of at most an hour: a limiter key counts in process until 80% of its budget, in the database past that. */
  countsInProcess?: boolean;
  /** Answers with the budget left in `RateLimit` headers; must stay off for a budget others also spend. */
  reportsRateLimit?: boolean;
}

/** The options of a mode that counts by the handler's answer: `success`, `fail` and `failseries`. */
interface OutcomeOpts extends LimiterBaseOpts {
  limits?: OutcomeLimits;
  /** Recorded for each counted failure; a refused attempt records none, keeping a limiter key's rows within the budget. */
  failureEvent?: SecurityEventType;
}

/** A limiter's mode, key, identifiers and the options its mode takes. */
export type RateLimiterArgs =
  | [mode: 'limit', key: string, identifiers: RateLimitKeyPart[], opts?: BudgetOpts]
  | [mode: Exclude<RateLimitMode, 'limit'>, key: string, identifiers: RateLimitKeyPart[], opts?: OutcomeOpts];
