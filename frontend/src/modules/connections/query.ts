// review:unreviewed

import { infiniteQueryOptions, queryOptions, useMutation } from '@tanstack/react-query';
import { t } from 'i18next';
import {
  type CreateLtiRegistrationLinkData,
  type CreateLtiRegistrationLinkResponse,
  createLtiRegistrationLink,
  type DeleteLtiConnectionData,
  deleteLtiConnection,
  listLtiConnections,
  listLtiContexts,
  type UpdateLtiConnectionData,
  type UpdateLtiConnectionResponse,
  updateLtiConnection,
} from 'sdk';
import type { ApiError } from '~/lib/api';
import { withStepUp } from '~/modules/auth/step-up/step-up';
import { toaster } from '~/modules/common/toaster/toaster';
import { cacheRemove, cacheUpdate } from '~/query/lists/cache-mutations';
import { tokenPaging } from '~/query/lists/infinite-query-options';
import { readWholeList } from '~/query/lists/read-whole-list';
import { inPlaceErrorMeta } from '~/query/query-meta';
import type { MutationData, QueryOrgContext } from '~/query/types';

const ltiConnectionKeys = {
  list: (path: QueryOrgContext) => ['connections', 'lti', path.organizationId] as const,
  contextIssues: (path: QueryOrgContext, connectionId: string) => ['connections', 'lti-context-issues', path.organizationId, connectionId] as const,
  createLink: ['connections', 'create-lti-registration-link'] as const,
  setStatus: ['connections', 'set-lti-status'] as const,
  delete: ['connections', 'delete-lti'] as const,
};

/** The LTI platforms the app is registered at for the organization's tenant. */
export const ltiConnectionsQueryOptions = (path: QueryOrgContext) =>
  queryOptions({
    queryKey: ltiConnectionKeys.list(path),
    queryFn: () => readWholeList((page) => listLtiConnections({ path, query: page })),
    meta: inPlaceErrorMeta(),
  });

const contextIssuesPageSize = 10;

/** The contexts of a connection whose last member import did not complete, a page at a time. */
export const ltiContextIssuesQueryOptions = (path: QueryOrgContext, connectionId: string) =>
  infiniteQueryOptions({
    queryKey: ltiConnectionKeys.contextIssues(path, connectionId),
    ...tokenPaging(contextIssuesPageSize, (page, signal) =>
      listLtiContexts({ path, query: { connectionId, hasImportIssue: true, ...page }, signal }),
    ),
  });

/** A one-use registration link; its value is returned once and never enters the cache. */
export const useCreateLtiRegistrationLinkMutation = () =>
  useMutation<CreateLtiRegistrationLinkResponse, ApiError, MutationData<CreateLtiRegistrationLinkData>>({
    mutationKey: ltiConnectionKeys.createLink,
    mutationFn: ({ path }) => withStepUp(() => createLtiRegistrationLink({ path })),
  });

export const useSetLtiConnectionStatusMutation = () =>
  useMutation<UpdateLtiConnectionResponse, ApiError, MutationData<UpdateLtiConnectionData>>({
    mutationKey: ltiConnectionKeys.setStatus,
    mutationFn: ({ path, body }) => withStepUp(() => updateLtiConnection({ path, body })),
    onSuccess: (connection, { path }) => cacheUpdate(ltiConnectionKeys.list(path), [connection]),
  });

export const useDeleteLtiConnectionMutation = () =>
  useMutation<void, ApiError, MutationData<DeleteLtiConnectionData>>({
    mutationKey: ltiConnectionKeys.delete,
    mutationFn: async ({ path }) => {
      await deleteLtiConnection({ path });
    },
    onSuccess: (_, { path }) => {
      cacheRemove(ltiConnectionKeys.list(path), [{ id: path.ltiConnectionId }]);
      toaster.success(t('c:success.delete_resource', { resource: t('c:connection') }));
    },
  });
