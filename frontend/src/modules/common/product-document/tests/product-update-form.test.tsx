// review:unreviewed

// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Attachment } from 'sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentProduct } from '~/modules/common/product-document/product-static-document';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the form hands its editor that this test reads. */
interface EditorProps {
  waitingFallback: ReactNode;
  upload: { persist: (attachments: Attachment[]) => Promise<void> };
}

/** The props the form last gave its editor, and the `draft` of each upload it persisted through them. */
const seen = vi.hoisted(() => {
  const state: { editor?: EditorProps; drafts: (boolean | undefined)[] } = { drafts: [] };
  return state;
});

// The form is under test with the upload it hands the editor; the editor, the static view and the attachment create are stand-ins.
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('~/modules/common/description/collaborative-blocknote', () => ({
  CollaborativeBlockNote: (props: EditorProps) => {
    seen.editor = props;
    return props.waitingFallback;
  },
}));
vi.mock('~/modules/common/description/description-updater', () => ({ saveDescription: vi.fn() }));
vi.mock('~/modules/common/product-document/product-static-document', () => ({
  productTitleLevel: 3,
  productDocumentOf: (product: DocumentProduct) => product.description,
  ProductStaticDocument: () => <div data-static />,
}));
vi.mock('~/modules/attachment/helpers/persist-attachments', () => ({
  persistAttachments: async (_attachments: Attachment[], options: { draft?: boolean }) => {
    seen.drafts.push(options.draft);
  },
}));

const { ProductUpdateForm } = await import('~/modules/common/product-document/product-update-form');

const product = (fields: Partial<DocumentProduct>): DocumentProduct => ({
  id: 'page-1',
  entityType: 'attachment',
  organizationId: 'org-1',
  name: 'A page',
  description: '',
  ...fields,
});

let root: Root;
let container: HTMLDivElement;

const render = (row: DocumentProduct) =>
  act(() =>
    root.render(
      <ProductUpdateForm
        product={row}
        canEdit
        update={() => undefined}
        contentApiRef={{ current: null }}
        onEditorReady={() => {}}
        onLeave={() => {}}
        onTitleLengthChange={() => {}}
      />,
    ),
  );

function editor() {
  if (!seen.editor) throw new Error('no editor rendered');
  return seen.editor;
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  seen.editor = undefined;
  seen.drafts.length = 0;
});

describe('product update form: files of a draft stay the uploader`s', () => {
  it('uploads into an unpublished product as drafts, and into a published one or one without drafts as its files', async () => {
    render(product({ publishedAt: null }));
    await editor().upload.persist([]);

    render(product({ publishedAt: '2026-01-01T00:00:00.000Z' }));
    await editor().upload.persist([]);

    render(product({}));
    await editor().upload.persist([]);

    expect(seen.drafts).toEqual([true, false, false]);
  });
});
