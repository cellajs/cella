// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { decodeLaunchState, ltiStorageKey } from '#/modules/auth/flows/lti/launch/helpers/launch-state';
import type { StorageExchange } from '#/modules/auth/flows/lti/launch/helpers/platform-storage-pages';
import type { ltiLaunchFormSchema } from '#/modules/auth/flows/lti/lti-schema';
import { isLtiConnection } from '#/modules/connections/connections-db';
import { findConnectionById } from '#/modules/connections/connections-queries';
import { connectionServes } from '#/modules/tenants/tenant-serving';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/**
 * A platform's launch post (1EdTech Security Framework 1.1, section 5.1.1.3), acted on only by the finish route.
 * @throws AppError 401 `lti_platform_unknown` for a state matching no serving LTI connection, 401 `lti_launch_invalid`
 *   when the platform posted an error or no ID token.
 */
export async function receiveLtiLaunchOp(form: z.infer<typeof ltiLaunchFormSchema>): Promise<StorageExchange> {
  const state = decodeLaunchState(form.state);
  const connection = state && (await findConnectionById(dbCtx, { id: state.connection }));
  if (!state || !connection || !isLtiConnection(connection) || !(await connectionServes(connection))) {
    throw new AppError(401, 'lti_platform_unknown', 'warn', { meta: { issuer: null } });
  }

  if (form.error || !form.id_token || !form.state) {
    log.warn('LTI launch rejected by the platform', { connectionId: connection.id, error: form.error ?? null });
    throw new AppError(401, 'lti_launch_invalid', 'warn', { meta: { rule: 'platform_error', connectionId: connection.id } });
  }

  return {
    subject: 'lti.get_data',
    target: state.target,
    origin: new URL(connection.config.authorizationEndpoint).origin,
    pageOrigin: connection.config.pageOrigin,
    key: ltiStorageKey(state.nonce),
    fields: { id_token: form.id_token, state: form.state },
  };
}
