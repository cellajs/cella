// review:unreviewed

import { z } from '@hono/zod-openapi';
import { parseJson } from 'shared/utils/parse-json';
import { maxLength } from '#/db/utils/constraints';

/** Login state the platform passes to the launch page, untrusted: the finish checks the launch itself. */
const launchStateSchema = z.object({ nonce: z.uuid(), target: z.string().min(1).max(maxLength.field).optional(), connection: z.uuid() });

export type LaunchState = z.infer<typeof launchStateSchema>;

/** The `state` of an authentication request, opaque to the platform. */
export const encodeLaunchState = (state: LaunchState) => Buffer.from(JSON.stringify(state)).toString('base64url');

/** The state a launch posts back; undefined when it is missing or malformed. */
export const decodeLaunchState = (value: string | undefined): LaunchState | undefined => {
  if (!value) return undefined;
  return launchStateSchema.safeParse(parseJson(Buffer.from(value, 'base64url').toString('utf8'))).data;
};

/** The key the login keeps the nonce's value under, in the frame's own storage or the platform's. */
export const ltiStorageKey = (nonce: string) => `lti_nonce_${nonce}`;
