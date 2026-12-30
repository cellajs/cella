// review:unreviewed

import '~/modules/common/product-document/product-document.css';
import { Suspense } from 'react';
import type { ChannelEntityType, EntityIdColumns, ProductEntityType } from 'shared';
import { seededTitleDocument } from '~/modules/common/blocknote/helpers/title-document';
import { LazyBlockNoteFullHtml } from '~/modules/common/blocknote/lazy-full-html';

/**
 * The heading level of block 0, and the only level the editor offers: no body heading outranks the title, and a title
 * made a paragraph can turn back.
 */
export const productTitleLevel = 3;

/** A product row whose description is a title document that edits in place: block 0 is the title, the rest is the body. */
export interface DocumentProduct extends Partial<EntityIdColumns<ChannelEntityType, string | null>> {
  id: string;
  entityType: ProductEntityType;
  organizationId: string;
  name: string;
  description: string;
  /** Null marks a draft, whose uploads stay private to the uploader. A product type without drafts omits it. */
  publishedAt?: string | null;
}

/** The document a product shows and edits: its own, or a lone title block of its name for a row with an empty description. */
export const productDocumentOf = (product: Pick<DocumentProduct, 'name' | 'description'>) =>
  product.description || seededTitleDocument(product.name, productTitleLevel);

interface ProductStaticDocumentProps {
  product: Pick<DocumentProduct, 'id' | 'entityType' | 'organizationId' | 'name' | 'description'>;
  /** The editor's just-committed content, painted before the cache settles. */
  descriptionOverride?: string;
  onReady?: () => void;
}

/** A product's title document as static HTML, in the box of its editor. */
export function ProductStaticDocument({ product, descriptionOverride, onReady }: ProductStaticDocumentProps) {
  return (
    <Suspense fallback={null}>
      <LazyBlockNoteFullHtml
        id={`${product.entityType}-document-static-${product.id}`}
        defaultValue={descriptionOverride ?? productDocumentOf(product)}
        files={{ organizationId: product.organizationId, opensPreview: true }}
        dense
        // BlockNoteView copies `className` onto its portal, so the height sits on the inner element
        className="product-document [&>.bn-static-editor]:min-h-8"
        onReady={onReady}
      />
    </Suspense>
  );
}
