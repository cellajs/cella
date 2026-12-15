// review:unreviewed

import i18n from 'i18next';
import type { ProductEntityType } from 'shared';
import { yjsFragmentName } from 'shared/documents/yjs-protocol';
import * as Y from 'yjs';
import { findInCache } from '~/query/lists/find-in-list-cache';

const maxLineLength = 60;

/** The first line of text in a document's fragment, depth first; null when it holds no text. */
export function firstLineOf(node: Y.XmlFragment | Y.XmlElement): string | null {
  for (const child of node.toArray()) {
    let text: string | null = null;
    if (child instanceof Y.XmlText) {
      const delta: { insert?: unknown }[] = child.toDelta();
      text =
        delta
          .map((op) => (typeof op.insert === 'string' ? op.insert : ''))
          .join('')
          .trim() || null;
    } else if (child instanceof Y.XmlElement) {
      text = firstLineOf(child);
    }
    if (text) return text;
  }
  return null;
}

export function firstLineOfUpdates(updates: Uint8Array[]): string | null {
  const doc = new Y.Doc();
  try {
    for (const update of updates) Y.applyUpdate(doc, update);
    return firstLineOf(doc.getXmlFragment(yjsFragmentName));
  } finally {
    doc.destroy();
  }
}

export function cachedEntityName(entityId: string, entityType: ProductEntityType): string | null {
  const name = findInCache<{ id: string; name?: unknown }>(entityType, entityId)?.name;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}

export function yDocLabel({ entityId, entityType, firstLine }: { entityId: string; entityType: ProductEntityType; firstLine?: string | null }) {
  const name = cachedEntityName(entityId, entityType);
  if (name) return name;
  if (firstLine) return `“${firstLine.length > maxLineLength ? `${firstLine.slice(0, maxLineLength).trimEnd()}…` : firstLine}”`;
  return i18n.t(`c:${entityType}`);
}
