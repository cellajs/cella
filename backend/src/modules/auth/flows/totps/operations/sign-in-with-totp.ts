// review:unreviewed

import type { RequestContext } from '#/core/context';
import { completeMfaChallenge } from '#/modules/auth/flows/mfa/operations/mfa-challenge';

/**
 * Completes this browser's MFA challenge with a TOTP code; a code alone never signs in.
 * @throws What `completeMfaChallenge` throws.
 */
export const signInWithTotpOp = (ctx: RequestContext, code: string) => completeMfaChallenge(ctx, { factor: 'totp', code });
