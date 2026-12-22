// review:unreviewed

import { queryOptions, useMutation } from '@tanstack/react-query';
import { t } from 'i18next';
import {
  type CreateServiceAccountData,
  type CreateServiceAccountResponse,
  createServiceAccount,
  listApiKeys,
  listServiceAccounts,
  type RevokeApiKeyData,
  type RevokeApiKeyResponse,
  revokeApiKey,
} from 'sdk';
import type { ApiError } from '~/lib/api';
import { withStepUp } from '~/modules/auth/step-up';
import { StepUpDismissedError } from '~/modules/auth/step-up-retry';
import { toaster } from '~/modules/common/toaster/toaster';
import { cacheCreate, cacheUpdate } from '~/query/lists/cache-mutations';
import { fetchAllPages } from '~/query/lists/fetch-all-pages';
import { queryClient } from '~/query/query-client';
import { inPlaceErrorMeta } from '~/query/query-meta';
import type { MutationData, QueryOrgContext } from '~/query/types';

const serviceAccountKeys = {
  list: (path: QueryOrgContext) => ['service-accounts', 'list', path.tenantId, path.organizationId] as const,
  apiKeys: (path: QueryOrgContext, accountId: string) => ['service-accounts', 'apiKeys', path.tenantId, path.organizationId, accountId] as const,
  create: ['service-accounts', 'create'] as const,
  revoke: ['service-accounts', 'revoke'] as const,
};

export const serviceAccountsQueryOptions = (path: QueryOrgContext) =>
  queryOptions({
    queryKey: serviceAccountKeys.list(path),
    queryFn: () => fetchAllPages((page) => listServiceAccounts({ path, query: page })),
    meta: inPlaceErrorMeta(),
  });

export const apiKeysQueryOptions = (path: QueryOrgContext, accountId: string) =>
  queryOptions({
    queryKey: serviceAccountKeys.apiKeys(path, accountId),
    queryFn: () => fetchAllPages((page) => listApiKeys({ path: { ...path, serviceAccountId: accountId }, query: page })),
    meta: inPlaceErrorMeta(),
  });

/** Creates the account with its first API key; this response is the only one that carries the secret. */
export const useCreateServiceAccountMutation = () =>
  useMutation<CreateServiceAccountResponse, ApiError, MutationData<CreateServiceAccountData>>({
    mutationKey: serviceAccountKeys.create,
    mutationFn: ({ path, body }) => withStepUp(() => createServiceAccount({ path, body })),
    onSuccess: ({ serviceAccount, apiKey }, { path }) => {
      cacheCreate(serviceAccountKeys.list(path), [serviceAccount]);
      // The secret never enters the cache; the listed row is the safe shape.
      if (apiKey) {
        const { secret: _secret, ...listed } = apiKey;
        queryClient.setQueryData(apiKeysQueryOptions(path, serviceAccount.id).queryKey, { results: [listed], totalSize: 1 });
      }
      toaster.success(t('c:success.create_resource', { resource: t('c:api_key') }));
    },
    onError(error) {
      if (error instanceof StepUpDismissedError) return;
      console.error('Error creating API key:', error);
    },
  });

export const useRevokeApiKeyMutation = () =>
  useMutation<RevokeApiKeyResponse, ApiError, MutationData<RevokeApiKeyData>>({
    mutationKey: serviceAccountKeys.revoke,
    mutationFn: ({ path }) => revokeApiKey({ path }),
    onSuccess: (revoked, { path }) => {
      cacheUpdate(serviceAccountKeys.apiKeys(path, path.serviceAccountId), [revoked]);
      toaster.success(t('c:success.revoke_resource', { resource: t('c:api_key') }));
    },
    onError(error) {
      console.error('Error revoking API key:', error);
    },
  });
