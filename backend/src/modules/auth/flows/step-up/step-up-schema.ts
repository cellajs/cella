// review:unreviewed

import { z } from '@hono/zod-openapi';
import { stepUpKinds, stepUpMethods } from '#/modules/auth/core/step-up/helpers/step-up';
import { webAuthnAssertionSchema } from '#/modules/auth/flows/passkeys/passkeys-schema';
import { totpCodeBodySchema } from '#/modules/auth/flows/totps/totps-schema';

export const stepUpQuerySchema = z.object({
  kind: z
    .enum(stepUpKinds)
    .default('account')
    .describe(
      'What the step-up is for: `system` (system routes), `factor` (API keys, service accounts and LTI registrations), `code` (adding an institution identity or assigning an admin role), `account` (account changes or deletion), `enroll` (enrolling a second factor).',
    ),
});

export const stepUpStateSchema = z.object({
  steppedUp: z.boolean().describe('Whether the session verified user presence recently enough for the requested step-up kind.'),
  methods: z.array(z.enum(stepUpMethods)).describe('Verification methods the user can use to satisfy the requested step-up kind.'),
});

/** One proof: a passkey assertion to a step-up challenge, a current TOTP code or the code of a step-up email. */
export const stepUpBodySchema = z.object({
  passkeyAssertion: webAuthnAssertionSchema.optional(),
  totpCode: totpCodeBodySchema.shape.code.optional(),
  emailCode: totpCodeBodySchema.shape.code.optional(),
});
