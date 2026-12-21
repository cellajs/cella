// review:unreviewed

import { isAuthMethodEnabled } from 'shared';
import type { StepUpProof } from '#/modules/auth/core/auth-methods';
import { TimeSpan } from '#/utils/time-span';

/** What a user can offer to step up; `enroll` sets up a new factor and steps the session up with it. */
export const stepUpMethods = ['passkey', 'totp', 'email', 'enroll'] as const;
export type StepUpMethod = (typeof stepUpMethods)[number];

/**
 * How much an action asks of the session:
 * - `system`, to read system routes: a held factor as this session's last proof, by its sign-in or a step-up at any time.
 * - `factor`, to hand out lasting access: a held second factor, or an SSO sign-in whose institution asserted MFA.
 * - `code`, to let someone in for longer than the session lives: a held factor, else an emailed code.
 * - `account`, to change or end the account: a held factor, else a sign-in within the window or an emailed code.
 * - `enroll`, to set up a factor: like `account`, plus an emailed code for a lost factor while MFA is off.
 */
export const stepUpKinds = ['system', 'factor', 'code', 'account', 'enroll'] as const;
export type StepUpKind = (typeof stepUpKinds)[number];

/** How long a sign-in or a step-up counts as a fresh proof of presence. */
export const stepUpWindow = new TimeSpan(10, 'm');

type Factor = Extract<StepUpMethod, 'passkey' | 'totp'>;

/** The second-factor methods the app has on: a factor of another method counts for nothing. */
export const countingFactorMethods = (): Factor[] => (['passkey', 'totp'] as const).filter((method) => isAuthMethodEnabled(method));

export interface StepUpState {
  /** The session proved its user's presence within the window, or at any time for `system`, well enough for the step-up kind. */
  steppedUp: boolean;
  /** What the user can offer to step up for the step-up kind. */
  methods: StepUpMethod[];
  /** The second factor that proves the session now, by a step-up or by its sign-in; null without one. */
  factor: Factor | null;
  /** The step-up stamp that proves presence; null when the sign-in proves it, or nothing does. */
  proof: StepUpProof | null;
  /** When the proving step-up stamp or sign-in was made, an ISO timestamp; null while not stepped up, and for `system`. */
  provenAt: string | null;
}
