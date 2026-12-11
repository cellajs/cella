// review status:unreviewed

import { appConfig } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '#/core/context';

const partitionByPermission = vi.fn();
vi.mock('#/permissions/split-by-permission', () => ({ partitionByPermission: (...args: unknown[]) => partitionByPermission(...args) }));
const getSignedUrlFromKey = vi.fn();
vi.mock('#/modules/attachment/helpers/signed-url', () => ({ getSignedUrlFromKey: (...args: unknown[]) => getSignedUrlFromKey(...args) }));

const { getPresignedUrlsOp } = await import('./get-presigned-urls');

const ctx = { var: { memberships: [] } } as unknown as ActorContext;

// Keys lie under the organization's upload prefix in the app's private bucket, like real uploads.
const attachmentA = {
  id: 'att-a',
  organizationId: 'org-1',
  createdBy: 'user-1',
  bucketName: appConfig.s3.privateBucketName,
  filename: 'a.jpg',
  contentType: 'image/jpeg',
  convertedContentType: null,
  keys: { original: 'org-1/user-1/a.jpg', preview: 'org-1/user-1/a-preview.jpg' },
};
const attachmentB = {
  id: 'att-b',
  organizationId: 'org-1',
  createdBy: 'user-2',
  bucketName: appConfig.s3.privateBucketName,
  filename: 'b.doc',
  contentType: 'application/msword',
  convertedContentType: 'application/pdf',
  keys: { original: 'org-1/user-2/b.doc', converted: 'org-1/user-2/b.pdf' },
};

const allow = (rows: { id: string }[]) => {
  partitionByPermission.mockResolvedValue({ allowed: rows, allowedIds: rows.map((row) => row.id) });
};

beforeEach(() => {
  vi.clearAllMocks();
  getSignedUrlFromKey.mockImplementation(async (key: string) => `https://signed.example/${key}`);
});

describe('getPresignedUrlsOp: fail-closed batch signing', () => {
  it('reads each id once, signs each allowed pair, and dedupes repeated pairs', async () => {
    allow([attachmentA, attachmentB]);

    const res = await getPresignedUrlsOp(ctx, {
      items: [
        { attachmentId: 'att-a', variant: 'preview' },
        { attachmentId: 'att-b', variant: 'original' },
        { attachmentId: 'att-a', variant: 'preview' },
      ],
    });

    expect(partitionByPermission).toHaveBeenCalledWith(ctx, 'read', 'attachment', ['att-a', 'att-b']);
    expect(getSignedUrlFromKey).toHaveBeenCalledTimes(2);
    expect(res).toEqual({
      results: [
        { attachmentId: 'att-a', variant: 'preview', url: `https://signed.example/${attachmentA.keys.preview}` },
        { attachmentId: 'att-b', variant: 'original', url: `https://signed.example/${attachmentB.keys.original}` },
      ],
      refusedIds: [],
    });
  });

  it('falls back to the original key when the requested variant is missing', async () => {
    allow([attachmentA]);

    const res = await getPresignedUrlsOp(ctx, { items: [{ attachmentId: 'att-a', variant: 'converted' }] });

    // A fallback to the original serves the original's declared type and name.
    expect(getSignedUrlFromKey).toHaveBeenCalledWith(attachmentA.keys.original, {
      bucketName: appConfig.s3.privateBucketName,
      contentType: attachmentA.contentType,
      filename: attachmentA.filename,
    });
    expect(res.results[0]?.variant).toBe('converted');
  });

  it('puts unresolved ids in refusedIds and never signs them', async () => {
    allow([attachmentA]);

    const res = await getPresignedUrlsOp(ctx, {
      items: [
        { attachmentId: 'att-a', variant: 'original' },
        { attachmentId: 'att-missing', variant: 'original' },
      ],
    });

    expect(getSignedUrlFromKey).toHaveBeenCalledTimes(1);
    expect(res.refusedIds).toEqual(['att-missing']);
  });

  it('puts denied ids in refusedIds, indistinguishable from missing ones', async () => {
    allow([attachmentA]);

    const res = await getPresignedUrlsOp(ctx, {
      items: [
        { attachmentId: 'att-a', variant: 'original' },
        { attachmentId: 'att-b', variant: 'original' },
        { attachmentId: 'att-missing', variant: 'original' },
      ],
    });

    expect(getSignedUrlFromKey).toHaveBeenCalledTimes(1);
    expect(res.refusedIds).toEqual(['att-b', 'att-missing']);
  });

  it('refuses a whole id when a requested variant names storage outside its organization, never signing it', async () => {
    const planted = { ...attachmentB, keys: { original: attachmentB.keys.original, preview: 'org-2/user-9/secret.jpg' } };
    const foreignBucket = { ...attachmentA, id: 'att-c', bucketName: 'another-apps-bucket' };
    allow([attachmentA, planted, foreignBucket]);

    const res = await getPresignedUrlsOp(ctx, {
      items: [
        { attachmentId: 'att-a', variant: 'original' },
        { attachmentId: 'att-b', variant: 'original' },
        { attachmentId: 'att-b', variant: 'preview' },
        { attachmentId: 'att-c', variant: 'original' },
      ],
    });

    expect(getSignedUrlFromKey).toHaveBeenCalledTimes(1);
    expect(res.results.map((item) => item.attachmentId)).toEqual(['att-a']);
    expect(res.refusedIds).toEqual(['att-b', 'att-c']);
  });

  it('succeeds with empty data when every item is refused', async () => {
    allow([]);

    const res = await getPresignedUrlsOp(ctx, { items: [{ attachmentId: 'att-missing', variant: 'original' }] });

    expect(res).toEqual({ results: [], refusedIds: ['att-missing'] });
    expect(getSignedUrlFromKey).not.toHaveBeenCalled();
  });
});
