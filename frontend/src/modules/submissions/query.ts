// review:unreviewed

import { infiniteQueryOptions, useMutation } from '@tanstack/react-query';
import { t } from 'i18next';
import {
  type ApproveSubmissionsResponse,
  approveSubmissions,
  batchDeleteSubmissions,
  type CreateSubmissionData,
  type CreateSubmissionResponse,
  createSubmission,
  type ListSubmissionsData,
  listSubmissions,
  type Submission,
} from 'sdk';
import { appConfig } from 'shared';
import { ApiError } from '~/lib/api';
import { withStepUp } from '~/modules/auth/step-up';
import { toastDeleteResult, toaster } from '~/modules/common/toaster/toaster';
import { submissionsSearchDefaults } from '~/modules/submissions/search-params-schemas';
import { cacheRemove, cacheUpdate } from '~/query/lists/cache-mutations';
import type { PageRequest } from '~/query/lists/fetch-all-pages';
import { tokenPaging } from '~/query/lists/infinite-query-options';
import { queryClient } from '~/query/query-client';
import type { ListFilters } from '~/query/types';
import { deleteInBatches } from '~/query/writes/delete-in-batches';

type SubmissionFilters = ListFilters<NonNullable<ListSubmissionsData['query']>>;
interface SubmissionsListParams extends SubmissionFilters {
  limit?: number;
}

const submissionsKeys = {
  table: {
    base: ['submissions', 'table'] as const,
    entries: (filters: SubmissionFilters) => [...submissionsKeys.table.base, filters] as const,
  },
  approve: ['submissions', 'approve'] as const,
  create: ['submissions', 'create'] as const,
  delete: ['submissions', 'delete'] as const,
};

const withDefaults = ({ q = submissionsSearchDefaults.q, orderBy = submissionsSearchDefaults.orderBy }: SubmissionFilters) => ({ q, orderBy });

const fetchSubmissionsPage = (filters: SubmissionFilters, page: PageRequest, signal?: AbortSignal) =>
  listSubmissions({ query: { ...withDefaults(filters), ...page }, signal });

export const submissionsListQueryOptions = ({ limit = appConfig.pageSizes.submissions, ...params }: SubmissionsListParams) => {
  const filters = withDefaults(params);

  return infiniteQueryOptions({
    queryKey: submissionsKeys.table.entries(filters),
    ...tokenPaging(limit, (page, signal) => fetchSubmissionsPage(filters, page, signal)),
  });
};

/** Public forms send one-shot requests: a failure shows at once, and the form never waits on offline replay. */
export const useCreateSubmissionMutation = () =>
  useMutation<CreateSubmissionResponse, ApiError, CreateSubmissionData['body']>({
    mutationKey: submissionsKeys.create,
    mutationFn: (body) => createSubmission({ body }),
    networkMode: 'always',
    retry: false,
    // The global handler toasts only an `ApiError`; this toasts any other failure.
    onError: (error) => {
      if (!(error instanceof ApiError)) toaster.error(t('c:server_unreachable.text'));
    },
  });

export const invalidateSubmissions = () => queryClient.invalidateQueries({ queryKey: submissionsKeys.table.base });

/** Lets each address sign up and create its own organization. */
export const useApproveSubmissionsMutation = () =>
  useMutation<ApproveSubmissionsResponse, ApiError, Submission[]>({
    mutationKey: submissionsKeys.approve,
    mutationFn: (submissions) => withStepUp(() => approveSubmissions({ body: { ids: submissions.map(({ id }) => id) } })),
    onSuccess: ({ rejectedIds }, submissions) => {
      const approved = submissions.filter(({ id }) => !rejectedIds.includes(id));
      cacheUpdate(
        submissionsKeys.table.base,
        approved.map((submission) => ({ ...submission, invited: true })),
      );
      if (approved.length) toaster.success(t('c:success.approve_waitlist', { count: approved.length }));
      else toaster.warning(t('c:approve_waitlist_none.text'));
    },
  });

export const useDeleteSubmissionMutation = () =>
  useMutation<void, ApiError, Submission[]>({
    mutationKey: submissionsKeys.delete,
    mutationFn: async (submissions) => {
      await withStepUp(() => deleteInBatches(submissions, (batch) => batchDeleteSubmissions({ body: { ids: batch.map(({ id }) => id) } })));
    },
    onSuccess: (_, submissions) => {
      cacheRemove(submissionsKeys.table.base, submissions);
      toastDeleteResult('c:submission', submissions.length);
    },
  });

export const fetchSubmissionsForExport = (filters: SubmissionFilters, page: PageRequest) => fetchSubmissionsPage(filters, page);
