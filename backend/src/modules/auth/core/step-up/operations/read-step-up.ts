// review:unreviewed

import type { Env, GuardVariables } from '#/core/context';
import { AppError } from '#/core/error';
import { baseDb } from '#/db/db';
import { findStepUpFacts } from '#/modules/auth/core/sessions/sessions-queries';
import {
  countingFactorMethods,
  type StepUpKind,
  type StepUpMethod,
  type StepUpState,
  stepUpWindow,
} from '#/modules/auth/core/step-up/helpers/step-up';
import { hashToken } from '#/utils/hash-token';
import { isoDateAgo } from '#/utils/iso-date';

const dbCtx = { var: { db: baseDb } };

interface StepUpContext {
  var: Pick<GuardVariables, 'session'> & Pick<Env['Variables'], 'stepUpCookie'>;
}

/**
 * Whether a session stands stepped up now for `kind`, and what its user can offer when it does not.
 * Read fresh from the database on every call: a stamp set in another process counts at once.
 * For a system-role account an SSO sign-in never counts, and an emailed code never replaces a factor it holds.
 */
export const readStepUp = async (ctx: StepUpContext, kind: StepUpKind): Promise<StepUpState> => {
  const { session, stepUpCookie } = ctx.var;
  const row = await findStepUpFacts(dbCtx, {
    sessionId: session.id,
    userId: session.userId,
    since: isoDateAgo(stepUpWindow),
    presentedSecret: stepUpCookie ? hashToken(stepUpCookie) : undefined,
  });
  if (!row) return { steppedUp: false, methods: [], factor: null, proof: null, provenAt: null };

  // An LTI launch is the platform's claim and a demo's session has no person behind it: neither sign-in counts toward a step-up.
  const signedInRecently = row.signedInRecently && session.authMethod !== 'lti' && session.authMethod !== 'anonymous';

  const held = { passkey: row.hasPasskey, totp: row.hasTotp };
  const factors = countingFactorMethods().filter((method) => held[method]);

  const ssoQualifies = row.stampedVia === 'sso' && !row.hasSystemRole;

  if (factors.length === 0) {
    if (kind === 'factor' || kind === 'system') {
      const steppedUp = ssoQualifies;
      // With no factor method on there is nothing to set up: the kind then passes on an institution's MFA alone.
      const canEnroll = countingFactorMethods().length > 0 && row.hasProvenEmail;
      return {
        steppedUp,
        methods: canEnroll ? ['enroll'] : [],
        factor: null,
        proof: steppedUp ? 'sso' : null,
        provenAt: steppedUp ? row.steppedUpAt : null,
      };
    }
    const emailOnly = row.hasSystemRole && kind !== 'account';
    const stamped = emailOnly ? row.stampedVia === 'email' : !!row.stampedVia;
    const signInQualifies = signedInRecently && !emailOnly && kind !== 'code';
    const provenAt = stamped ? row.steppedUpAt : signInQualifies ? row.createdAt : null;
    const proof = stamped ? row.stampedVia : null;
    return { steppedUp: provenAt !== null, methods: row.hasProvenEmail ? ['email'] : [], factor: null, proof, provenAt };
  }

  // The step-up cookie ends with the window: a stamp from any time of this session counts for a system read without it.
  if (kind === 'system') {
    const factor = factors.find((method) => method === session.authMethod || method === row.steppedUpVia) ?? null;
    return { steppedUp: factor !== null, methods: factors, factor, proof: null, provenAt: null };
  }

  const stampedWith = factors.find((method) => method === row.stampedVia);
  const signedInWith = signedInRecently ? factors.find((method) => method === session.authMethod) : undefined;
  const factor = stampedWith ?? signedInWith ?? null;

  // With MFA off the mailbox signs the account in: letting the mailbox replace a lost factor weakens nothing.
  const offersRecovery = row.hasProvenEmail && !row.mfaRequired && !row.hasSystemRole;
  const recovery: StepUpMethod[] = offersRecovery ? [kind === 'enroll' ? 'email' : 'enroll'] : [];
  const recovered = recovery.includes('email') && row.stampedVia === 'email';

  const byStamp = !!stampedWith || ssoQualifies || recovered;
  const provenAt = byStamp ? row.steppedUpAt : signedInWith ? row.createdAt : null;
  return { steppedUp: provenAt !== null, methods: [...factors, ...recovery], factor, proof: byStamp ? row.stampedVia : null, provenAt };
};

/** The 403 `step_up_required` refusal, with the methods the user can offer in `meta.methods`. */
export const stepUpRequired = (methods: StepUpMethod[]) => new AppError(403, 'step_up_required', 'info', { meta: { methods } });

/**
 * Refuses a session not stepped up for `kind`; the routes that step up admit no anonymous session.
 * @throws AppError 403 `step_up_required` with what the user can offer in `meta.methods`.
 */
export const requireStepUp = async (ctx: StepUpContext, kind: StepUpKind): Promise<StepUpState> => {
  const state = await readStepUp(ctx, kind);
  if (!state.steppedUp) throw stepUpRequired(state.methods);
  return state;
};
