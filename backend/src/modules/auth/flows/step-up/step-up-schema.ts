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
      'The step-up kind asked about: `system` reads system routes, `factor` hands out lasting access, `code` adds an institution identity or gives a role that administers, `account` changes or ends the account, `enroll` sets up a second factor.',
    ),
});

export const stepUpStateSchema = z.object({
  steppedUp: z.boolean().describe('The session proved its user present recently enough for the step-up kind.'),
  methods: z.array(z.enum(stepUpMethods)).describe('What the user can offer to step up for the step-up kind.'),
});

/** One proof: a passkey assertion to a step-up challenge, a current TOTP code or the code of a step-up email. */
export const stepUpBodySchema = z.object({
  passkeyAssertion: webAuthnAssertionSchema.optional(),
  totpCode: totpCodeBodySchema.shape.code.optional(),
  emailCode: totpCodeBodySchema.shape.code.optional(),
});
