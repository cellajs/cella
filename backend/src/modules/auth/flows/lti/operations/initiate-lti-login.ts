// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { AppError } from '#/core/app-error';
import { baseDb } from '#/db/db';
import { issueHandoffToken } from '#/modules/auth/core/tokens/token-lifecycle';
import { encodeLaunchState, ltiStorageKey } from '#/modules/auth/flows/lti/helpers/launch-state';
import type { StorageExchange } from '#/modules/auth/flows/lti/helpers/platform-storage-pages';
import { ltiLaunchUrl } from '#/modules/auth/flows/lti/helpers/registration-request';
import type { ltiLoginParamsSchema } from '#/modules/auth/flows/lti/lti-schema';
import { findActiveLtiConnections } from '#/modules/connections/connections-queries';
import { log } from '#/utils/logger';

/** Connections and tokens sit outside RLS, and login runs before any transaction sets a tenant. */
const dbCtx = { var: { db: baseDb } };

/**
 * A login initiation (1EdTech Security Framework 1.1, section 5.1.1); no redirect URL comes from the request.
 * @throws AppError 401 `lti_platform_unknown` for an issuer and client id of no active connection, 401
 *   `lti_launch_invalid` without a login hint.
 */
export async function initiateLtiLoginOp(params: z.infer<typeof ltiLoginParamsSchema>): Promise<StorageExchange> {
  const { iss: issuer, client_id: clientId, login_hint: loginHint, lti_message_hint: messageHint } = params;
  const connections = issuer ? await findActiveLtiConnections(dbCtx, { issuer, clientIds: clientId ? [clientId] : undefined }) : [];
  // Two connections of one issuer and no client id leave the login ambiguous.
  if (connections.length !== 1) throw new AppError(401, 'lti_platform_unknown', 'warn', { meta: { issuer: issuer ?? null } });
  const [connection] = connections;
  const authorization = new URL(connection.config.authorizationEndpoint);
  const target = params.lti_storage_target || undefined;

  if (!loginHint) throw new AppError(401, 'lti_launch_invalid', 'warn', { meta: { rule: 'login_hint', connectionId: connection.id } });

  const nonce = await issueHandoffToken(dbCtx, { kind: 'lti-nonce', organizationId: connection.organizationId, connectionId: connection.id });
  const request = {
    scope: 'openid',
    response_type: 'id_token',
    response_mode: 'form_post',
    prompt: 'none',
    client_id: connection.clientId,
    redirect_uri: ltiLaunchUrl(),
    login_hint: loginHint,
    ...(messageHint && { lti_message_hint: messageHint }),
    nonce: nonce.id,
    state: encodeLaunchState({ nonce: nonce.id, target, connection: connection.id }),
  };
  for (const [name, value] of Object.entries(request)) authorization.searchParams.set(name, value);

  log.info('LTI login', { connectionId: connection.id, organizationId: connection.organizationId });
  return {
    subject: 'lti.put_data',
    target,
    origin: authorization.origin,
    pageOrigin: connection.config.pageOrigin,
    key: ltiStorageKey(nonce.id),
    value: nonce.rawToken,
    next: authorization.href,
  };
}
