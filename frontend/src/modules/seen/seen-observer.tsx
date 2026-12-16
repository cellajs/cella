// review:unreviewed

import type { ProductEntityType } from 'shared';
import { isDebugMode } from '~/env';
import { getSeenChannelId } from '~/modules/seen/helpers';
import { type SeenMeta, seenStore } from '~/modules/seen/seen-store';

const elementMeta = new WeakMap<Element, SeenMeta>();
const markedIds = new Set<string>();

for (const id of seenStore.getState().flushedIds) markedIds.add(id);

let sharedObserver: IntersectionObserver | null = null;
let observerRefCount = 0;

function retainObserver() {
  observerRefCount++;
  sharedObserver ??= new IntersectionObserver(
    (entries) => {
      const markProductSeen = seenStore.getState().markProductSeen;

      for (const entry of entries) {
        if (!entry.isIntersecting) continue;

        const meta = elementMeta.get(entry.target);
        if (!meta) continue;

        if (markedIds.has(meta.productId)) {
          sharedObserver?.unobserve(entry.target);
          continue;
        }

        if (isDebugMode) console.debug('[SeenObserver] intersected:', meta.productType, meta.productId.slice(0, 8));

        try {
          markProductSeen(meta);
        } catch (error) {
          console.error('[SeenObserver] markProductSeen threw:', error);
        }
        markedIds.add(meta.productId);
        sharedObserver?.unobserve(entry.target);
      }
    },
    { root: null, threshold: 0 },
  );
  return sharedObserver;
}

function releaseObserver() {
  observerRefCount--;
  if (observerRefCount > 0 || !sharedObserver) return;
  sharedObserver.disconnect();
  sharedObserver = null;
  observerRefCount = 0;
}

interface SeenObserverProps {
  /** A product row with its ancestor id columns, which pick the channel its view counts under. */
  row: Record<string, unknown> & { id: string; entityType: ProductEntityType; tenantId: string; organizationId: string };
}

/** Draws nothing: it marks the row seen once its place enters the viewport. */
export function SeenObserver({ row }: SeenObserverProps) {
  const { id: productId, entityType: productType, tenantId, organizationId } = row;
  if (markedIds.has(productId)) return null;

  const observe = (node: HTMLSpanElement) => {
    elementMeta.set(node, { tenantId, organizationId, channelId: getSeenChannelId(productType, row), productType, productId });
    retainObserver().observe(node);
    return () => {
      elementMeta.delete(node);
      sharedObserver?.unobserve(node);
      releaseObserver();
    };
  };

  return <span ref={observe} data-entity-id={productId} aria-hidden className="pointer-events-none absolute inset-0" />;
}
