// review:unreviewed

import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { isUnpublishedDraft } from 'shared';
import type { BlockNoteContentApi } from '~/modules/common/blocknote/blocknote-editor';
import { titleError } from '~/modules/common/blocknote/helpers/title-document';
import { CollaborativeBlockNote } from '~/modules/common/description/collaborative-blocknote';
import { saveDescription } from '~/modules/common/description/description-updater';
import { productEditorMedia } from '~/modules/common/product-document/product-editor-media';
import {
  type DocumentProduct,
  ProductStaticDocument,
  productDocumentOf,
  productTitleLevel,
} from '~/modules/common/product-document/product-static-document';
import { resolveProductHome } from '~/modules/entities/product-placement';

/** The product's own update `mutate`: the write of an editor that saves through the API (Yjs off). The editor awaits no save, and a failed one reports itself. */
export type ProductDescriptionUpdate = (ops: { description: string }) => unknown;

interface ProductUpdateFormProps {
  product: DocumentProduct;
  canEdit: boolean;
  update: ProductDescriptionUpdate;
  contentApiRef: RefObject<BlockNoteContentApi | null>;
  onEditorReady: () => void;
  onLeave: () => void;
  /** Takes `titleError` of each commit. */
  onTitleProblem: (problem: string | undefined) => void;
}

/** The editor of a product's document: `CollaborativeBlockNote` with the title placeholder, heading level, homed uploads and write of a product. */
export function ProductUpdateForm({ product, canEdit, update, contentApiRef, onEditorReady, onLeave, onTitleProblem }: ProductUpdateFormProps) {
  const { t } = useTranslation();
  const { organizationId } = product;
  // A live session patches the caches with the registered derivation; the relay owns the write.
  const onCommit = (description: string, collaborative: boolean) => {
    onTitleProblem(titleError(description));
    return saveDescription(product.entityType, product, description, collaborative, update);
  };

  const media = productEditorMedia(organizationId, resolveProductHome(product.entityType, product), isUnpublishedDraft(product));

  return (
    <CollaborativeBlockNote
      entityType={product.entityType}
      entityId={product.id}
      organizationId={organizationId}
      canEdit={canEdit}
      description={productDocumentOf(product)}
      onCommit={onCommit}
      contentApiRef={contentApiRef}
      onEditorReady={onEditorReady}
      // The component the editor replaces, so the swap moves nothing.
      waitingFallback={<ProductStaticDocument product={product} />}
      upload={media.upload}
      ariaLabel={t(`c:${product.entityType}`)}
      titlePlaceholder={t('c:title')}
      headingLevels={[productTitleLevel]}
      commitOnEveryChange
      dense
      onCmdEnter={onLeave}
      onEscape={onLeave}
      className="product-document [&>.bn-editor]:min-h-8"
    />
  );
}
