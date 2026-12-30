// review:unreviewed

interface ProductDocumentHandle {
  /** Enters editing in place, or runs the edit intercept of a card that edits elsewhere. */
  edit: () => void;
  /** Builds the editor behind the static document, so an edit that follows opens it live. */
  warm: () => void;
}

/** Handles of the mounted, editable documents by product id. A product can show in two cards at once; the one mounted last edits. */
const handles = new Map<string, ProductDocumentHandle[]>();

export function registerProductDocument(productId: string, handle: ProductDocumentHandle) {
  handles.set(productId, [...(handles.get(productId) ?? []), handle]);
  return () => {
    const remaining = (handles.get(productId) ?? []).filter((registered) => registered !== handle);
    if (remaining.length > 0) handles.set(productId, remaining);
    else handles.delete(productId);
  };
}

/** Asks the product's document to start editing. False when none is registered, so a caller ahead of the mount can ask again. */
export function editProductDocument(productId: string): boolean {
  const handle = handles.get(productId)?.at(-1);
  handle?.edit();
  return !!handle;
}

export function warmProductDocument(productId: string) {
  handles.get(productId)?.at(-1)?.warm();
}
