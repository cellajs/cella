// review:unreviewed

import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { getRateLimiterInstance, getRetryAfter, keyPartOf, refundAttempt, reserveAttempt } from '#/middlewares/rate-limiter/buckets';
import type { LimiterStore } from '#/middlewares/rate-limiter/types';

const daySeconds = 60 * 60 * 24;
const addressLimits = { points: 1, duration: daySeconds };

/**
 * One invitation email per address in a tenant a day.
 * Keyed by tenant and address: another tenant cannot use up the day, and withdrawing and inviting again stays counted.
 */
const addressEmails = getRateLimiterInstance({ keyPrefix: 'invitationEmailAddress', ...addressLimits });

/** A tenant's invitation emails a day, capped by `invitationEmailsPerDay` for all its admins together. */
const tenantEmails = getRateLimiterInstance({ keyPrefix: 'invitationEmailTenant', points: 1, duration: daySeconds });

const addressKey = (tenantId: string, email: string) => keyPartOf('tenantId', tenantId) + keyPartOf('email', email);

/** The tenant whose day the caps count. */
export interface InvitationEmailsContext {
  var: Pick<ActorContext['var'], 'tenantId' | 'tenant'>;
}

interface TakeInvitationEmailsInput {
  sendNow: string[];
  /** Number of invitations a draft's publish emails later; they count toward the tenant's total now. */
  sendAtPublish?: number;
}

/** What a take reserved; `emails` is every address asked for, and an `emailedInLastDay` one gets no email and no new link. */
export interface TakenInvitationEmails {
  emails: string[];
  emailedInLastDay: Set<string>;
  /** Each reservation's store, the database's or its in-memory insurance: a refund goes back to that store. */
  reserved: { addresses: Map<string, LimiterStore>; tenant?: { store: LimiterStore; points: number } };
}

/** A take that reserved nothing, for emails whose caps were taken before. */
export const nothingTaken = (): TakenInvitationEmails => ({ emails: [], emailedInLastDay: new Set(), reserved: { addresses: new Map() } });

/**
 * Takes a request's invitation emails from both caps before any row is written; a held-back address costs nothing.
 * @throws AppError 429 `invitation_limit_reached` with `meta.retryAfter` in seconds when the tenant's day cannot hold
 *   the emails; nothing is taken then.
 */
export async function takeInvitationEmails(
  ctx: InvitationEmailsContext,
  { sendNow, sendAtPublish = 0 }: TakeInvitationEmailsInput,
): Promise<TakenInvitationEmails> {
  const { tenantId, tenant } = ctx.var;

  const reservations = await Promise.all(
    sendNow.map(async (email) => ({ email, reservation: await reserveAttempt(addressEmails, addressKey(tenantId, email), addressLimits) })),
  );
  const emailedInLastDay = new Set(reservations.flatMap(({ email, reservation }) => (reservation.allowed ? [] : [email])));
  const addresses = new Map(reservations.flatMap(({ email, reservation }) => (reservation.allowed ? [[email, reservation.store] as const] : [])));

  const count = sendNow.length - emailedInLastDay.size + sendAtPublish;
  const budget = tenant.restrictions.rateLimits.invitationEmailsPerDay;
  if (!count || budget === 'unlimited') return { emails: sendNow, emailedInLastDay, reserved: { addresses } };

  const total = await reserveAttempt(tenantEmails, tenantId, { points: budget, duration: daySeconds }, count);
  if (total.allowed) return { emails: sendNow, emailedInLastDay, reserved: { addresses, tenant: { store: total.store, points: count } } };

  for (const [email, store] of addresses) await refundAttempt(store, addressKey(tenantId, email));
  throw new AppError(429, 'invitation_limit_reached', 'warn', { meta: { retryAfter: getRetryAfter(total.state.msBeforeNext) } });
}

/**
 * Gives back what `takeInvitationEmails` reserved.
 * @param emails - The addresses whose email did not go out; without it, everything, a draft invitation's points included.
 */
export async function refundInvitationEmails(ctx: InvitationEmailsContext, { reserved }: TakenInvitationEmails, emails?: string[]): Promise<void> {
  const { tenantId } = ctx.var;
  const given = [...reserved.addresses].filter(([email]) => !emails || emails.includes(email));
  for (const [email, store] of given) await refundAttempt(store, addressKey(tenantId, email));

  const points = emails ? given.length : (reserved.tenant?.points ?? 0);
  if (reserved.tenant && points) await refundAttempt(reserved.tenant.store, tenantId, points);
}
