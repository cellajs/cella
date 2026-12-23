// review:unreviewed

import { appConfig } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActorContext } from '#/core/context';

const partitionByPermission = vi.fn();
vi.mock('#/permissions/split-by-permission', () => ({ partitionByPermission: (...args: unknown[]) => partitionByPermission(...args) }));
const getSignedUrlFromKey = vi.fn();
vi.mock('#/modules/attachment/helpers/signed-url', () => ({ getSignedUrlFromKey: (...args: unknown[]) => getSignedUrlFromKey(...args) }));

const { presignAttachmentUrlsOp } = await import('./presigned-urls');

// A test mock: the op hands the context only to the mocked `partitionByPermission`.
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
  partitionByPermission.mockResolvedValue({ allowed: rows });
};

beforeEach(() => {
  vi.clearAllMocks();
  getSignedUrlFromKey.mockImplementation(async (key: string) => `https://signed.example/${key}`);
});

describe('presignAttachmentUrlsOp: fail-closed batch signing', () => {
  it('falls back to the original key when the requested variant is missing', async () => {
    allow([attachmentA]);

    const res = await presignAttachmentUrlsOp(ctx, { items: [{ attachmentId: 'att-a', variant: 'converted' }] });

    // A fallback to the original serves the original's declared type and name.
    expect(getSignedUrlFromKey).toHaveBeenCalledWith(attachmentA.keys.original, {
      bucketName: appConfig.s3.privateBucketName,
      contentType: attachmentA.contentType,
      filename: attachmentA.filename,
    });
    expect(res.results[0]?.variant).toBe('converted');
  });

  it('rejects a whole id when a requested variant identifies storage outside its organization, never signing it', async () => {
    const planted = { ...attachmentB, keys: { original: attachmentB.keys.original, preview: 'org-2/user-9/secret.jpg' } };
    const foreignBucket = { ...attachmentA, id: 'att-c', bucketName: 'another-apps-bucket' };
    allow([attachmentA, planted, foreignBucket]);

    const res = await presignAttachmentUrlsOp(ctx, {
      items: [
        { attachmentId: 'att-a', variant: 'original' },
        { attachmentId: 'att-b', variant: 'original' },
        { attachmentId: 'att-b', variant: 'preview' },
        { attachmentId: 'att-c', variant: 'original' },
      ],
    });

    expect(getSignedUrlFromKey).toHaveBeenCalledTimes(1);
    expect(res.results.map((item) => item.attachmentId)).toEqual(['att-a']);
    expect(res.rejectedIds).toEqual(['att-b', 'att-c']);
  });
});
