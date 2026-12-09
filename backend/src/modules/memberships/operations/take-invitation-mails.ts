import type { ActorContext } from '#/core/context';
import { AppError } from '#/core/error';
import { getRateLimiterInstance, getRetryAfter, keyPartOf, refundAttempt, reserveAttempt } from '#/middlewares/rate-limiter/buckets';
import type { LimiterStore } from '#/middlewares/rate-limiter/types';

const day = 60 * 60 * 24;
const addressLimits = { points: 1, duration: day };

/**
 * One invitation mail per address in a tenant a day.
 * Keyed by tenant and address: another tenant cannot use up the day, and withdrawing and inviting again stays counted.
 */
const addressMails = getRateLimiterInstance({ keyPrefix: 'invitationMailAddress', ...addressLimits });

/** A tenant's invitation mails a day, capped by `invitationEmailsPerDay` for all its admins together. */
const tenantMails = getRateLimiterInstance({ keyPrefix: 'invitationMailTenant', points: 1, duration: day });

const addressKey = (tenantId: string, email: string) => keyPartOf('tenantId', tenantId) + keyPartOf('email', email);

/** The tenant whose day the caps count. */
export type InvitationMailsContext = { var: Pick<ActorContext['var'], 'tenantId' | 'tenant'> };

interface TakeInvitationMailsInput {
  mailNow: string[];
  /** Number of invitations a draft's publish mails later; they count toward the tenant's total now. */
  mailAtPublish?: number;
}

/** What a take reserved; `emails` is every address asked for, and a `mailedInLastDay` one gets no mail and no new link. */
export interface TakenInvitationMails {
  emails: string[];
  mailedInLastDay: Set<string>;
  /** Each reservation's store, the database's or its in-memory insurance: a refund goes back to that store. */
  reserved: { addresses: Map<string, LimiterStore>; tenant?: { store: LimiterStore; points: number } };
}

/** A take that reserved nothing, for mails whose caps were taken before. */
export const nothingTaken = (): TakenInvitationMails => ({ emails: [], mailedInLastDay: new Set(), reserved: { addresses: new Map() } });

/**
 * Takes a request's invitation mails from both caps before any row is written; a held-back address costs nothing.
 * @throws AppError 429 `invitation_limit_reached` with `meta.retryAfter` in seconds when the tenant's day cannot hold
 *   the mails; nothing is taken then.
 */
export async function takeInvitationMails(
  ctx: InvitationMailsContext,
  { mailNow, mailAtPublish = 0 }: TakeInvitationMailsInput,
): Promise<TakenInvitationMails> {
  const { tenantId, tenant } = ctx.var;

  const reservations = await Promise.all(
    mailNow.map(async (email) => ({ email, reservation: await reserveAttempt(addressMails, addressKey(tenantId, email), addressLimits) })),
  );
  const mailedInLastDay = new Set(reservations.flatMap(({ email, reservation }) => (reservation.allowed ? [] : [email])));
  const addresses = new Map(reservations.flatMap(({ email, reservation }) => (reservation.allowed ? [[email, reservation.store] as const] : [])));

  const count = mailNow.length - mailedInLastDay.size + mailAtPublish;
  const budget = tenant.restrictions.rateLimits.invitationEmailsPerDay;
  if (!count || budget === 'unlimited') return { emails: mailNow, mailedInLastDay, reserved: { addresses } };

  const total = await reserveAttempt(tenantMails, tenantId, { points: budget, duration: day }, count);
  if (total.allowed) return { emails: mailNow, mailedInLastDay, reserved: { addresses, tenant: { store: total.store, points: count } } };

  for (const [email, store] of addresses) await refundAttempt(store, addressKey(tenantId, email));
  throw new AppError(429, 'invitation_limit_reached', 'warn', { meta: { retryAfter: getRetryAfter(total.state.msBeforeNext) } });
}

/**
 * Gives back what `takeInvitationMails` reserved.
 * @param emails - The addresses whose mail did not go out; without it, everything, a held invitation's points included.
 */
export async function refundInvitationMails(ctx: InvitationMailsContext, { reserved }: TakenInvitationMails, emails?: string[]): Promise<void> {
  const { tenantId } = ctx.var;
  const given = [...reserved.addresses].filter(([email]) => !emails || emails.includes(email));
  for (const [email, store] of given) await refundAttempt(store, addressKey(tenantId, email));

  const points = emails ? given.length : (reserved.tenant?.points ?? 0);
  if (reserved.tenant && points) await refundAttempt(reserved.tenant.store, tenantId, points);
}
