// review:unreviewed

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentProduct } from '~/modules/common/product-document/product-static-document';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The document is under test with its handle, the store and the card around it; the two views are stand-ins.
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));
vi.mock('~/modules/common/product-document/product-static-document', () => ({ ProductStaticDocument: () => <div data-static /> }));
vi.mock('~/modules/common/product-document/product-update-form', () => ({ ProductUpdateForm: () => <div data-editor /> }));

const { ProductDocument } = await import('~/modules/common/product-document/product-document');
const { useProductCardStore } = await import('~/modules/common/product-document/product-card-store');
const { editProductDocument, warmProductDocument } = await import('~/modules/common/product-document/product-document-handles');

const titled = (title: string) => JSON.stringify([{ type: 'heading', props: { level: 3 }, content: [{ type: 'text', text: title, styles: {} }] }]);

const product = (fields: Partial<DocumentProduct>): DocumentProduct => ({
  id: 'page-1',
  entityType: 'attachment',
  organizationId: 'org-1',
  name: 'A page',
  description: titled('A page'),
  ...fields,
});
const page = (fields: Partial<DocumentProduct> = {}) => product(fields);
const material = (fields: Partial<DocumentProduct> = {}) => product({ id: 'material-1', name: 'Reader', description: '', ...fields });

const update = vi.fn(async () => undefined);
const intercept = vi.fn();

interface CardProps {
  product: DocumentProduct;
  /** Sets the cards of one test apart when they show the same product. */
  card?: string;
  canEdit?: boolean;
  onEditIntercept?: () => void;
}

/** A card as a feed or a list renders it around the document. */
function Card({ product, card = product.id, canEdit = true, onEditIntercept }: CardProps) {
  return (
    <div data-test-card={card} tabIndex={-1}>
      <ProductDocument product={product} canEdit={canEdit} update={update} cardSelector="[data-test-card]" onEditIntercept={onEditIntercept} />
    </div>
  );
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  act(() => useProductCardStore.getState().reset());
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const render = (...cards: CardProps[]) => act(() => root.render(cards.map((props) => <Card key={props.card ?? props.product.id} {...props} />)));
const editingId = () => useProductCardStore.getState().editingId;
const editorOf = (card: string) => container.querySelector(`[data-test-card="${card}"] [data-editor]`);
const message = () => container.querySelector('p.text-destructive')?.textContent;
const pressOn = (target: Element) => act(() => target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })));

describe('product document: the handle the controls around a card call', () => {
  it('starts editing in place on an edit, and shows the editor', () => {
    render({ product: page() });
    expect(editorOf('page-1')).toBeNull();

    let edited = false;
    act(() => {
      edited = editProductDocument('page-1');
    });

    expect(edited).toBe(true);
    expect(editingId()).toBe('page-1');
    expect(editorOf('page-1')).not.toBeNull();
  });

  it('mounts the editor behind the static on a warm, without editing', () => {
    render({ product: page() });

    act(() => warmProductDocument('page-1'));

    expect(editorOf('page-1')).not.toBeNull();
    expect(container.querySelector('[data-static]')).not.toBeNull();
    expect(editingId()).toBeNull();
  });

  it('runs the intercept of a card that edits elsewhere, and neither edits nor warms in place', () => {
    render({ product: page(), onEditIntercept: intercept });

    act(() => warmProductDocument('page-1'));
    act(() => {
      editProductDocument('page-1');
    });

    expect(intercept).toHaveBeenCalledTimes(1);
    expect(editingId()).toBeNull();
    expect(editorOf('page-1')).toBeNull();
  });

  it('registers nothing for a viewer who may not edit', () => {
    render({ product: page(), canEdit: false });

    expect(editProductDocument('page-1')).toBe(false);
    expect(editingId()).toBeNull();
  });

  it('edits nothing before the document is mounted, and edits once it is', () => {
    expect(editProductDocument('page-1')).toBe(false);

    render({ product: page() });

    let edited = false;
    act(() => {
      edited = editProductDocument('page-1');
    });
    expect(edited).toBe(true);
  });

  it('lets the document mounted last edit for a product shown twice, and the earlier one after it leaves', () => {
    render({ product: page(), card: 'feed' }, { product: page(), card: 'sheet', onEditIntercept: intercept });

    act(() => {
      editProductDocument('page-1');
    });
    expect(intercept).toHaveBeenCalledTimes(1);
    expect(editingId()).toBeNull();

    render({ product: page(), card: 'feed' });
    act(() => {
      editProductDocument('page-1');
    });
    expect(intercept).toHaveBeenCalledTimes(1);
    expect(editingId()).toBe('page-1');
  });

  it('unregisters and gives up the editing flag when the card leaves', () => {
    render({ product: page() });
    act(() => {
      editProductDocument('page-1');
    });

    render();

    expect(editingId()).toBeNull();
    expect(editProductDocument('page-1')).toBe(false);
  });
});

describe('product document: the title check an edit starts with', () => {
  it('reports a missing title for a row without one', () => {
    render({ product: page({ name: '', description: '' }) });

    act(() => {
      editProductDocument('page-1');
    });

    expect(message()).toBe('c:resource_required');
  });

  it('counts the name of a row stored without a document', () => {
    render({ product: material() });

    act(() => {
      editProductDocument('material-1');
    });

    expect(editingId()).toBe('material-1');
    expect(message()).toBeUndefined();
  });
});

describe('product document: leaving editing', () => {
  it('ends on a press outside the card and not on one inside it', () => {
    render({ product: page() });
    act(() => {
      editProductDocument('page-1');
    });
    const card = container.querySelector('[data-test-card="page-1"]') as HTMLElement;

    pressOn(card);
    expect(editingId()).toBe('page-1');

    pressOn(document.body);
    expect(editingId()).toBeNull();
  });

  it('keeps editing on a press in an overlay that belongs to the session', () => {
    render({ product: page() });
    act(() => {
      editProductDocument('page-1');
    });
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    document.body.append(menu);

    pressOn(menu);

    expect(editingId()).toBe('page-1');
    menu.remove();
  });

  it('ends when focus moves to another card', () => {
    render({ product: page() }, { product: page({ id: 'page-2' }) });
    act(() => {
      editProductDocument('page-1');
    });
    const first = container.querySelector('[data-test-card="page-1"]') as HTMLElement;
    const second = container.querySelector('[data-test-card="page-2"]') as HTMLElement;

    act(() => first.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: second })));

    expect(editingId()).toBeNull();
  });
});
