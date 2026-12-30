// review:unreviewed

import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { titleFromDocument } from 'shared/documents/text-from-block';
import { useLatestRef } from '~/hooks/use-latest-ref';
import { DocumentClamp } from '~/modules/common/blocknote/document-clamp';
import { titleMaxLength } from '~/modules/common/blocknote/helpers/title-document';
import { DescriptionLayers } from '~/modules/common/description/description-layers';
import { useInPlaceDescription } from '~/modules/common/description/use-in-place-description';
import { useMatchTerms } from '~/modules/common/match-highlight/match-terms';
import { useMatchHighlight } from '~/modules/common/match-highlight/use-match-highlight';
import { productCardStore, useProductCardStore } from '~/modules/common/product-document/product-card-store';
import { registerProductDocument } from '~/modules/common/product-document/product-document-handles';
import { type DocumentProduct, ProductStaticDocument } from '~/modules/common/product-document/product-static-document';
import { type ProductDescriptionUpdate, ProductUpdateForm } from '~/modules/common/product-document/product-update-form';

interface ProductDocumentProps {
  product: DocumentProduct;
  canEdit: boolean;
  update: ProductDescriptionUpdate;
  /** Matches the card element around the document: focus moving to another such card, or a press outside this one, ends editing. */
  cardSelector: string;
  /** Runs in place of the inline editor: the navigation of a card outside the home channel feed. */
  onEditIntercept?: () => void;
}

/**
 * A product's title document in place: the static render, the live editor and the hand-off between them. Editing starts
 * through the registered handle (`editProductDocument`) and ends on focus or a press outside the card.
 */
export function ProductDocument({ product, canEdit, update, cardSelector, onEditIntercept }: ProductDocumentProps) {
  const { t } = useTranslation();

  const editing = useProductCardStore((state) => state.editingId === product.id);
  const expanded = useProductCardStore((state) => state.expandedIds[product.id] === true);
  // A search match may sit below the preview, so a searched list shows documents whole.
  const searching = useMatchTerms().length > 0;
  const [draftTitleLength, setDraftTitleLength] = useState<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const inPlace = useInPlaceDescription({ editing, canEdit, description: product.description });
  const { warm } = inPlace;

  const propsRef = useLatestRef({ canEdit, name: product.name, description: product.description, onEditIntercept });

  useEffect(() => {
    if (!editing) setDraftTitleLength(null);
  }, [editing]);

  // The card's menu, an edit hotkey and an edit deep link reach the document through this handle.
  useEffect(() => {
    if (!canEdit) return;
    const edit = () => {
      const { canEdit, name, description, onEditIntercept } = propsRef.current;
      if (onEditIntercept) return onEditIntercept();
      if (!canEdit) return;
      setDraftTitleLength(titleFromDocument(description).length || name.length);
      productCardStore.getState().startEditing(product.id);
    };
    // Intercepted cards never edit in place, so they never warm.
    const warmEditor = () => {
      if (!propsRef.current.onEditIntercept) warm('menu');
    };
    return registerProductDocument(product.id, { edit, warm: warmEditor });
  }, [canEdit, product.id, propsRef, warm]);

  useEffect(() => {
    if (!editing) return;
    const card = containerRef.current?.closest<HTMLElement>(cardSelector);
    if (!card) return;
    const handleFocusOut = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (next instanceof Element && next.closest(cardSelector) && !card.contains(next)) stopEditing(product.id);
    };

    // Capture phase: the decision precedes the pressed element's handler. Pointerdown: a press that starts a selection counts.
    const handlePointerDown = (event: PointerEvent) => {
      const { target } = event;
      if (!(target instanceof Element) || card.contains(target)) return;
      // Portalled outside the card but part of the editing session: BlockNote's own UI and the app's overlays.
      if (target.closest('[class^="bn-"], [class*=" bn-"]')) return;
      if (target.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) return;
      if (target.closest('[data-slot="toast-viewport"]')) return;
      stopEditing(product.id);
    };

    card.addEventListener('focusout', handleFocusOut);
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      card.removeEventListener('focusout', handleFocusOut);
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [editing, product.id, cardSelector]);

  // An unmounted card (a recycled row, a route change, a collapsed tile) must not keep the editing flag.
  useEffect(() => () => stopEditing(product.id), [product.id]);

  const titleInvalid = draftTitleLength !== null && (draftTitleLength === 0 || draftTitleLength > titleMaxLength);

  // The card is found from a box-less wrapper: the layers keep their own ref.
  return (
    <div ref={containerRef} className="contents">
      <DescriptionLayers
        inPlace={inPlace}
        className="min-h-8"
        staticView={
          <DocumentClamp
            document={inPlace.staticOverride ?? product.description}
            expanded={expanded || searching}
            onExpand={() => productCardStore.getState().expand(product.id)}
          >
            <MatchedStaticDocument product={product} descriptionOverride={inPlace.staticOverride} onReady={inPlace.onStaticReady} />
          </DocumentClamp>
        }
        editor={
          <ProductUpdateForm
            product={product}
            canEdit={canEdit}
            update={update}
            contentApiRef={inPlace.apiRef}
            onEditorReady={inPlace.onEditorReady}
            onLeave={() => stopEditing(product.id)}
            onTitleLengthChange={setDraftTitleLength}
          />
        }
      />
      {editing && titleInvalid && (
        <p className="text-destructive text-xs">
          {draftTitleLength === 0
            ? t('c:resource_required', { resource: t('c:title') })
            : t('c:title_too_long.text', { current: draftTitleLength, max: titleMaxLength })}
        </p>
      )}
    </div>
  );
}

const stopEditing = (productId: string) => productCardStore.getState().stopEditing(productId);

/** The static document with the terms of the enclosing `MatchTerms` painted over it. */
function MatchedStaticDocument(props: ComponentProps<typeof ProductStaticDocument>) {
  const ref = useMatchHighlight();

  return (
    <span ref={ref} className="contents">
      <ProductStaticDocument {...props} />
    </span>
  );
}
