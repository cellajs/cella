// review:unreviewed

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CarouselItemData } from '~/modules/attachment/attachment-viewer';
import type { CustomBlock } from '~/modules/common/blocknote/types';

const { signedOriginal, signedPdf, rows, local, openAttachmentDialog, updateAttachmentDialog } = vi.hoisted(() => ({
  signedOriginal: 'https://storage.test/original?response-content-type=application%2Foctet-stream',
  signedPdf: 'https://storage.test/converted?response-content-type=application%2Fpdf',
  rows: new Map<string, object>(),
  /** The variant this device holds, by attachment id. */
  local: new Map<string, string>(),
  openAttachmentDialog: vi.fn(),
  updateAttachmentDialog: vi.fn(),
}));

vi.mock('~/modules/attachment/dialog/open-attachment-dialog', () => ({ openAttachmentDialog, updateAttachmentDialog }));
vi.mock('~/modules/attachment/query', () => ({ findAttachmentInCache: (id: string) => rows.get(id), fetchAttachment: async () => null }));
vi.mock('~/modules/attachment/offline/download-service', () => ({ downloadService: { queueForDownload: async () => {} } }));
vi.mock('~/modules/attachment/offline/storage-service', () => ({
  attachmentStorage: {
    getSharedBlobUrl: async () => null,
    createBlobUrlWithVariant: async (id: string) => {
      const actualVariant = local.get(id);
      return actualVariant ? { url: `blob:${actualVariant}`, actualVariant, contentType: 'stored/type' } : null;
    },
  },
}));
vi.mock('~/modules/attachment/presign-batch', () => ({
  getPresignedUrlBatched: async (_id: string, variant: string) => (variant === 'converted' ? signedPdf : signedOriginal),
  PresignRejectedError: class extends Error {},
}));

const { openMediaBlocks } = await import('~/modules/common/blocknote/helpers/open-attachment');

const context = { tenantId: 'tenant-1', organizationId: '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b' };
const id = '0199a1b2-c3d4-7e5f-8a6b-1c2d3e4f5a6b';
const pdf = 'application/pdf';
const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A file block and its row; `converted` is the type of the PDF copy the upload made of it. */
const fileBlock = (name: string, mimeType: string, converted: string | null): CustomBlock => {
  const keys = { original: 'org/file', ...(converted && { converted: 'org/file.pdf' }) };
  rows.set(id, { id, ...context, publicBucket: false, contentType: mimeType, convertedContentType: converted, keys });
  const size = { size: 0, width: 0, height: 0 };
  const props = { name, mimeType, url: id, attachmentId: id, ...size, excerpt: '', caption: '', backgroundColor: 'default' } as const;
  return { id: 'block-1', type: 'file', content: undefined, children: [], props };
};

const opened = (): CarouselItemData => openAttachmentDialog.mock.calls[0][0].attachments[0];

describe('openMediaBlocks', () => {
  beforeEach(() => {
    rows.clear();
    local.clear();
    vi.clearAllMocks();
    openAttachmentDialog.mockReturnValue({});
  });

  // The viewer drew a pasted file's PDF copy as text: it got the copy's URL under the file's own type
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['notes.md', 'text/markdown', pdf, { url: signedOriginal, contentType: 'text/markdown', convertedContentType: null }],
    ['parse.ts', 'text/plain', pdf, { url: signedOriginal, contentType: 'text/typescript', convertedContentType: null }],
    ['team.csv', 'text/csv', null, { url: signedOriginal, contentType: 'text/csv', convertedContentType: null }],
    ['plan.docx', docx, pdf, { url: signedPdf, contentType: docx, convertedContentType: pdf }],
  ])('opens %s with the type of the file its URL serves', async (name, mimeType, converted, slide) => {
    await openMediaBlocks([fileBlock(name, mimeType, converted)], context, {});
    expect(opened()).toMatchObject(slide);
  });

  it('takes the type of a PDF copy from its signed URL when the row is not loaded', async () => {
    const block = fileBlock('plan.docx', docx, pdf);
    rows.clear();
    await openMediaBlocks([block], context, {});
    expect(opened()).toMatchObject({ url: signedPdf, convertedContentType: pdf });
  });

  it('gives an upload still on this device its own type, not the type of the PDF copy in storage', async () => {
    local.set(id, 'raw');
    await openMediaBlocks([fileBlock('plan.docx', docx, pdf)], context, {});
    expect(opened()).toMatchObject({ url: 'blob:raw', contentType: docx, convertedContentType: null });
  });

  it('opens a document at once without the URL it shows, which may serve its PDF copy', async () => {
    await openMediaBlocks([fileBlock('notes.md', 'text/markdown', pdf)], context, {
      shown: new Map([['block-1', signedPdf]]),
    });
    expect(opened().url).toBe('');
    expect(updateAttachmentDialog.mock.calls[0][1]).toMatchObject([{ url: signedOriginal }]);
  });
});
