// review:unreviewed

import { accessScopes } from 'shared';
import { AppError } from '#/core/app-error';
import type { ActorContext } from '#/core/context';
import { generateApiKey } from '#/modules/service-accounts/helpers/api-key';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';
import { countActiveApiKeys, insertApiKey } from '#/modules/service-accounts/service-accounts-queries';
import type { ApiKeyInput } from '#/modules/service-accounts/service-accounts-schema';
import { lockTenantQuota } from '#/modules/tenants/quota-lock';
import { requireTenantQuota } from '#/modules/tenants/tenant-restrictions';

interface IssueApiKeyOpts {
  account: Pick<ServiceAccountModel, 'id' | 'organizationId' | 'oauthClientId' | 'connectionId'>;
  key: ApiKeyInput;
}

/**
 * Generates a secret key within the tenant's `apiKey` quota and stores its hash, prefix and last four; `all` stores the offered scopes that exist at issue.
 * @returns The stored key, and the plaintext for the response that shows it once.
 * @throws AppError 409 `installation_takes_no_api_key` for an account with an `oauthClientId` or a `connectionId`.
 * @throws AppError 403 `restrict_by_app` when the tenant already holds its quota of active API keys.
 */
export async function issueApiKey(ctx: ActorContext, { account, key }: IssueApiKeyOpts) {
  if (account.oauthClientId || account.connectionId)
    throw new AppError(409, 'installation_takes_no_api_key', 'warn', { meta: { serviceAccountId: account.id } });
  const { id: actorId, organizationId } = account;
  // Locked before the count: two creates in one tenant count one after the other.
  await lockTenantQuota(ctx, { organizationId, key: 'apiKey' });
  requireTenantQuota(ctx, 'apiKey', await countActiveApiKeys(ctx, { organizationId }));
  const { key: secret, parsed } = generateApiKey();
  const apiKey = await insertApiKey(ctx, {
    values: {
      actorId,
      organizationId,
      name: key.name,
      scopes: key.scopes === 'all' ? [...accessScopes.offered] : key.scopes,
      expiresAt: key.expiresAt,
      createdBy: ctx.var.actor.id,
      ...parsed,
    },
  });
  return { apiKey, secret };
}
