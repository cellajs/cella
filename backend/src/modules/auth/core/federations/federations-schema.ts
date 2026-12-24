// review:unreviewed

import { z } from '@hono/zod-openapi';
import { type FederationKey, isFederationKey } from 'shared';
import { federationKeys } from '#/modules/auth/core/federations/federation-keys';
import { maxLength } from '#/schemas';

/** A federation key of the app's config; `type` keeps the docs to a string and the enum of declared federations. */
export const federationKeySchema = z
  .string()
  .max(maxLength.field)
  .pipe(z.custom<FederationKey>((value) => typeof value === 'string' && isFederationKey(value), { message: 'Unknown federation' }))
  .openapi({
    type: 'string',
    description: 'Federation key defined in `appConfig.federations`.',
    ...(federationKeys.length ? { enum: federationKeys } : {}),
  });

/** A federation as a response identifies it: its config key and name. */
export const federationRefSchema = z.object({ key: federationKeySchema, name: z.string() });
