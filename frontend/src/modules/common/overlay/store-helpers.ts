// review:unreviewed

import { useEffect, useEffectEvent } from 'react';
import { getRouter } from '~/routes/-router-instance';

interface Closable {
  /** False while the overlay plays its exit; its renderer then drops the entry. */
  open: boolean;
  onClose?: (isCleanup?: boolean) => void;
}

export interface CloseOptions {
  isCleanup?: boolean;
}

/** `onOpenChange` details of a store overlay, which has no Base UI trigger: Base UI reports only its closes. */
export interface OverlayCloseDetails {
  reason: string;
  event?: Event;
  cancel: () => void;
  allowPropagation: () => void;
}

export const updateById = <T extends { id: unknown }>(items: T[], id: T['id'], updates: Partial<T>): T[] =>
  items.map((item) => (item.id === id ? { ...item, ...updates } : item));

/** Marks the open entries of `toClose` closed, then runs their `onClose`: a callback that navigates inside set() would render a stale frame. */
export function closeAndNotify<T extends Closable>(commit: (items: T[]) => void, items: T[], toClose: T[], opts?: CloseOptions) {
  const closing = toClose.filter((item) => item.open);
  if (!closing.length) return;
  commit(items.map((item) => (closing.includes(item) ? { ...item, open: false } : item)));
  for (const item of closing) item.onClose?.(opts?.isCleanup);
}

/** Deletes the closed entries, of `id` alone when given: a renderer calls it once the exit ends. */
export const dropClosed = <T extends Closable & { id: unknown }>(items: T[], id?: T['id']) =>
  items.filter((item) => item.open || (id !== undefined && item.id !== id));

export function useOnPathChange(callback: (pathname: string) => void) {
  const onPathChange = useEffectEvent(callback);

  useEffect(
    () =>
      getRouter().subscribe('onBeforeLoad', ({ pathChanged, toLocation }) => {
        if (pathChanged) onPathChange(toLocation.pathname);
      }),
    [],
  );
}
