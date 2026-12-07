import { isStrategyEnabled } from 'shared';
import type { Env } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { getStepUpFacts } from '#/modules/auth/core/sessions/sessions-queries';
import { type StepUpMethod, type StepUpState, type StepUpTier, stepUpWindow } from '#/modules/auth/core/step-up/helpers/step-up';
import { hashToken } from '#/utils/hash-token';
import { isoDateAgo } from '#/utils/iso-date';

const dbCtx = { var: { db: baseDb } };

/** A session as one request presents it: its facts, and the step-up cookie this browser holds. */
type StepUpContext = { var: Pick<Env['Variables'], 'session' | 'stepUpCookie'> };

const factorMethods = ['passkey', 'totp'] as const;

/**
 * Whether a session stands stepped up now for `tier`, and what its user can offer when it does not (see `stepUpTiers`).
 * A factor the user holds (for a method the app has on) counts when proven within the window: by a step-up, by setting
 * it up, by the MFA completion that minted the session or by a passkey sign-in. So does an SSO sign-in stamped `sso`.
 * A user without a factor proves a fresh first factor for `account` and `enroll`: a sign-in within the window or an
 * emailed code. An account without a proven address is offered nothing by mail, and so cannot enroll either. An app
 * with no factor method on reads `factor` as `account`, since nobody could set one up. Read fresh from the database,
 * so a stamp set in another process counts at once.
 *
 * The system role rests on the account's own factor: for a system-role account an SSO sign-in never counts as one, an
 * emailed code never replaces one it holds, and its first is set up with an emailed code alone.
 */
export const readStepUp = async (ctx: StepUpContext, tier: StepUpTier): Promise<StepUpState> => {
  const { session, stepUpCookie } = ctx.var;
  const row = await getStepUpFacts(dbCtx, {
    sessionId: session.id,
    userId: session.userId,
    since: isoDateAgo(stepUpWindow),
    presentedSecret: stepUpCookie ? hashToken(stepUpCookie) : undefined,
  });
  if (!row) return { steppedUp: false, methods: [], factor: null, proof: null, provenAt: null };

  // An LTI launch is the platform's word, no proof of presence here: an embedded session steps up with nothing.
  const signedInRecently = row.signedInRecently && session.authStrategy !== 'lti';
  const canEnroll = factorMethods.some((method) => isStrategyEnabled(method));
  const effectiveTier = tier === 'factor' && !canEnroll ? 'account' : tier;

  const held = { passkey: row.hasPasskey, totp: row.hasTotp };
  const factors = factorMethods.filter((method) => held[method] && isStrategyEnabled(method));

  const ssoCounts = row.stampedVia === 'sso' && !row.hasSystemRole;

  if (factors.length === 0) {
    if (effectiveTier === 'factor') {
      const steppedUp = ssoCounts;
      return {
        steppedUp,
        methods: row.hasProvenEmail ? ['enroll'] : [],
        factor: null,
        proof: steppedUp ? 'sso' : null,
        provenAt: steppedUp ? row.steppedUpAt : null,
      };
    }
    const emailOnly = row.hasSystemRole && effectiveTier === 'enroll';
    const stamped = emailOnly ? row.stampedVia === 'email' : !!row.stampedVia;
    const provenAt = stamped ? row.steppedUpAt : signedInRecently && !emailOnly ? row.createdAt : null;
    const proof = stamped ? row.stampedVia : null;
    return { steppedUp: provenAt !== null, methods: row.hasProvenEmail ? ['email'] : [], factor: null, proof, provenAt };
  }

  // Only a factor the user holds counts: an emailed code stands in for one only while setting up a new factor.
  const stampedWith = factors.find((method) => method === row.stampedVia);
  const signedInWith = signedInRecently ? factors.find((method) => method === session.authStrategy) : undefined;
  const factor = stampedWith ?? signedInWith ?? null;

  // With MFA off the mailbox signs the account in, so it may also replace a lost factor without weakening anything.
  const offersRecovery = canEnroll && row.hasProvenEmail && !row.mfaRequired && !row.hasSystemRole;
  const recovery: StepUpMethod[] = offersRecovery ? [effectiveTier === 'enroll' ? 'email' : 'enroll'] : [];
  const recovered = recovery.includes('email') && row.stampedVia === 'email';

  const byStamp = !!stampedWith || ssoCounts || recovered;
  const provenAt = byStamp ? row.steppedUpAt : signedInWith ? row.createdAt : null;
  return { steppedUp: provenAt !== null, methods: [...factors, ...recovery], factor, proof: byStamp ? row.stampedVia : null, provenAt };
};

/** The refusal of an action the session has not stepped up for: 403 `step_up_required` with what the user can offer in `meta.methods`. */
export const stepUpRequired = (methods: StepUpMethod[]) => new AppError(403, 'step_up_required', 'info', { meta: { methods } });

/**
 * Refuses an action of `tier` on a session that does not stand stepped up for it. An anonymous session never reaches
 * this: the routes that step up admit none.
 * @returns The step-up state, with the factor that proves the session.
 * @throws AppError 403 `step_up_required` with what the user can offer in `meta.methods`.
 */
export const requireStepUp = async (ctx: StepUpContext, tier: StepUpTier): Promise<StepUpState> => {
  const state = await readStepUp(ctx, tier);
  if (!state.steppedUp) throw stepUpRequired(state.methods);
  return state;
};
