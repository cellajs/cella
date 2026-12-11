// review status:unreviewed

import { accessScopes } from 'shared';
import type { DbContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { InsertApiKeyModel } from '#/modules/service-accounts/api-keys-db';
import { mintApiKey } from '#/modules/service-accounts/helpers/api-key';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';
import { insertApiKey } from '#/modules/service-accounts/service-accounts-queries';
import type { ApiKeyInput } from '#/modules/service-accounts/service-accounts-schema';

interface IssueApiKeyOpts extends Pick<InsertApiKeyModel, 'createdBy'> {
  account: Pick<ServiceAccountModel, 'id' | 'tenantId' | 'oauthClientId' | 'connectionId'>;
  key: ApiKeyInput;
}

/**
 * Mints a secret key and stores its hash, prefix and last four; `all` stores the scopes that exist at issue.
 * @returns The stored key, and the plaintext for the response that shows it once.
 * @throws AppError 409 `installation_takes_no_api_key` for an account with an `oauthClientId` or a `connectionId`.
 */
export async function issueApiKey(ctx: DbContext, { account, createdBy, key }: IssueApiKeyOpts) {
  if (account.oauthClientId || account.connectionId)
    throw new AppError(409, 'installation_takes_no_api_key', 'warn', { meta: { serviceAccountId: account.id } });
  const { id: actorId, tenantId } = account;
  const { key: secret, parsed } = mintApiKey('secret');
  const apiKey = await insertApiKey(ctx, {
    values: {
      actorId,
      tenantId,
      name: key.name,
      scopes: key.scopes === 'all' ? [...accessScopes.all] : key.scopes,
      expiresAt: key.expiresAt,
      createdBy,
      ...parsed,
    },
  });
  return { apiKey, secret };
}
