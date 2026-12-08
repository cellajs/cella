import { isStrategyEnabled } from 'shared';
import type { StepUpProof } from '#/modules/auth/core/strategies';
import { TimeSpan } from '#/utils/time-span';

/**
 * What a user can offer to step up: a second factor they hold (`passkey`, `totp`), an emailed code (`email`), or
 * setting up a new factor (`enroll`), which steps the session up with it.
 */
export const stepUpMethods = ['passkey', 'totp', 'email', 'enroll'] as const;
export type StepUpMethod = (typeof stepUpMethods)[number];

/**
 * How much an action asks of the session:
 * - `factor`: it hands out lasting access (an API key, a service account, an OAuth grant), so it needs a second factor
 *   the user holds, or an SSO sign-in whose institution asserted MFA. A user without a factor sets one up first.
 * - `account`: it changes or ends the account (a provider connect, a factor delete, MFA, account deletion): a factor
 *   the user holds, else a sign-in within the window or an emailed code.
 * - `enroll`: it sets up a factor. As `account`, and a user with a lost factor may use an emailed code while MFA is off.
 */
export const stepUpTiers = ['factor', 'account', 'enroll'] as const;
export type StepUpTier = (typeof stepUpTiers)[number];

/** How long a sign-in or a step-up counts as a fresh proof of presence. */
export const stepUpWindow = new TimeSpan(10, 'm');

type Factor = Extract<StepUpMethod, 'passkey' | 'totp'>;

/** The second-factor methods the app has on: a factor of another method counts for nothing. */
export const countingFactorMethods = (): Factor[] => (['passkey', 'totp'] as const).filter((method) => isStrategyEnabled(method));

export interface StepUpState {
  /** The session proved its user's presence within the window, well enough for the tier. */
  steppedUp: boolean;
  /** What the user can offer to step up for the tier. */
  methods: StepUpMethod[];
  /** The second factor that proves the session now, by a step-up or by its sign-in; null without one. */
  factor: Factor | null;
  /** The stamp the stand rests on (a factor, an emailed code, an institution's asserted MFA); null when the sign-in itself stands, or nothing does. */
  proof: StepUpProof | null;
  /** When the proof that stands was made (the step-up stamp, or the sign-in), an ISO timestamp; null while not stepped up. */
  provenAt: string | null;
}
