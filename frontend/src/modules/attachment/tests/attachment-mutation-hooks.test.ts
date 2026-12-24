// review:unreviewed

import { QueryObserver } from '@tanstack/react-query';
import type { Attachment } from 'sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '~/lib/api';
import { requiredAttachmentHome } from '~/modules/attachment/tests/attachment-home';
import { callHook, goOffline, goOnline, mutationsOf, queryClient, resetMutationHooks } from '~/query/tests/mutation-hooks-kit';

interface Req {
  path: Record<string, string | undefined>;
  body: Record<string, unknown> | Record<string, unknown>[];
}
const { batchCreateAttachments, updateAttachment } = vi.hoisted(() => ({
  batchCreateAttachments: vi.fn(async (_req: Req): Promise<{ results: unknown[]; rejectedIds: string[] }> => ({ results: [], rejectedIds: [] })),
  updateAttachment: vi.fn(async (_req: Req): Promise<unknown> => ({})),
}));

vi.mock('sdk', async (importOriginal) => ({ ...(await importOriginal<typeof import('sdk')>()), batchCreateAttachments, updateAttachment }));
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { info: vi.fn(), error: vi.fn() } }));

const { attachmentQueryKeys, useAttachmentCreateMutation, useAttachmentUpdateMutation } = await import('~/modules/attachment/query');

const ctx = { organizationId: 'org-1' };
const home = requiredAttachmentHome(ctx.organizationId);
const homeKey = attachmentQueryKeys.list.home(ctx.organizationId, home.homeChannelId);

/** The fields the mutation callbacks read, plus those a parsed create body requires. */
const attachment = (id: string, overrides: Partial<Attachment> = {}) =>
  ({
    id,
    entityType: 'attachment',
    name: id,
    filename: `${id}.png`,
    contentType: 'image/png',
    size: 1024,
    keys: { original: `${id}.png` },
    ...ctx,
    ...home.columns,
    ...overrides,
  }) as Attachment;
const att1 = '01970000-0000-7000-8000-000000000001';
const att2 = '01970000-0000-7000-8000-000000000002';

const homeList = () => queryClient.getQueryData<{ results: Attachment[] }>(homeKey)?.results ?? [];
const detail = (id: string) => queryClient.getQueryData<Attachment>(attachmentQueryKeys.detail.byId(id));

afterEach(resetMutationHooks);

describe('attachment mutation hooks', () => {
  it('puts the stored row over the copy an edit left in the cache while its create was queued, with that edit still on it', async () => {
    queryClient.setQueryData(homeKey, { results: [], totalSize: 0 });
    goOffline(batchCreateAttachments, updateAttachment);
    // A test mock: the row stands in for the create variables.
    callHook(() => useAttachmentCreateMutation(ctx.organizationId)).mutate([attachment(att1)] as never);
    await vi.waitFor(() => expect(mutationsOf('attachment', 'create').filter(({ state }) => state.isPaused)).toHaveLength(1));

    // An open detail holds the optimistic row, and the edit waits behind the create as an update of its own.
    queryClient.setQueryData(attachmentQueryKeys.detail.byId(att1), homeList()[0]);
    callHook(() => useAttachmentUpdateMutation(ctx.organizationId)).mutate({ id: att1, ops: { name: 'Renamed' } });
    await vi.waitFor(() => expect(detail(att1)).toMatchObject({ name: 'Renamed', _optimistic: true }));
    expect(mutationsOf('attachment', 'update')).toHaveLength(1);

    batchCreateAttachments.mockImplementation(async ({ body }) => ({
      results: (body as Attachment[]).map(({ id, name }) => attachment(id, { name, bucketName: 'stored' })),
      rejectedIds: [],
    }));
    let resolveUpdate = (_row: Attachment) => {};
    updateAttachment.mockImplementation(() => new Promise((resolve) => (resolveUpdate = resolve)));
    const online = goOnline();
    await vi.waitFor(() => expect(updateAttachment).toHaveBeenCalledOnce());

    // The create settled with the name it was sent with: the stored row shows the queued edit, never the older name.
    expect(homeList()).toContainEqual(attachment(att1, { name: 'Renamed', bucketName: 'stored' }));
    expect(detail(att1)).toEqual(attachment(att1, { name: 'Renamed', bucketName: 'stored' }));

    resolveUpdate(attachment(att1, { name: 'Renamed', bucketName: 'stored' }));
    await online;
    await vi.waitFor(() => expect(mutationsOf('attachment', 'update').every(({ state }) => state.status === 'success')).toBe(true));
    expect(detail(att1)).toEqual(attachment(att1, { name: 'Renamed', bucketName: 'stored' }));
  });

  it('fetches the row of a rejected edit again in its detail and its lists, once the write queued behind it has settled', async () => {
    const fetched = attachment(att1, { name: 'Remote' });
    const fetches = vi.fn();
    const observe = <T>(queryKey: readonly unknown[], data: T, response: T) => {
      queryClient.setQueryData(queryKey, data);
      const queryFn = async () => {
        fetches(mutationsOf('attachment', 'update').map(({ state }) => state.status));
        return response;
      };
      return new QueryObserver(queryClient, { queryKey, queryFn, staleTime: Number.POSITIVE_INFINITY }).subscribe(() => {});
    };
    const rows = (row: Attachment) => ({ results: [row, attachment(att2)], totalSize: 2 });
    const stops = [
      observe(homeKey, rows(attachment(att1)), rows(fetched)),
      observe(attachmentQueryKeys.detail.byId(att1), attachment(att1), fetched),
    ];
    updateAttachment.mockRejectedValueOnce(new ApiError({ status: 403, type: 'forbidden' }));
    updateAttachment.mockImplementation(async () => attachment(att2, { name: 'Renamed too' }));

    const { mutate } = callHook(() => useAttachmentUpdateMutation(ctx.organizationId));
    mutate({ id: att1, ops: { name: 'Renamed' } });
    mutate({ id: att2, ops: { name: 'Renamed too' } });

    await vi.waitFor(() => expect([detail(att1)?.name, homeList()[0].name]).toEqual(['Remote', 'Remote']));
    expect(fetches.mock.calls).toEqual([[['error', 'success']], [['error', 'success']]]);
    for (const stop of stops) stop();
  });
});
