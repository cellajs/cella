// review:unreviewed

import { useEffect, useEffectEvent } from 'react';
import { getRouter } from '~/routes/-router-instance';

/** Runs as the overlay starts to close. `isCleanup`: a route change or an unmounting host took it away, no person or feature closed it. */
export type OverlayOnClose = (isCleanup?: boolean) => void;

interface Closable {
  id: string;
  /** False while the overlay plays its exit; its renderer then drops the entry. */
  open: boolean;
  onClose?: OverlayOnClose;
}

export interface CloseOptions {
  isCleanup?: boolean;
}

/** What `onOpenChange` passes; a store overlay has no Base UI trigger and only ever reports a close. */
export interface OverlayCloseDetails {
  reason: string;
  event?: Event;
  cancel: () => void;
  allowPropagation: () => void;
}

export const updateById = <T extends Closable>(items: T[], id: string, updates: Partial<T>): T[] =>
  items.map((item) => (item.id === id ? { ...item, ...updates } : item));

/** Marks the open entries of `toClose` closed, then runs their `onClose` on the committed state. */
export function closeAndNotify<T extends Closable>(commit: (items: T[]) => void, items: T[], toClose: T[], opts?: CloseOptions) {
  const closing = toClose.filter((item) => item.open);
  if (!closing.length) return;
  commit(items.map((item) => (closing.includes(item) ? { ...item, open: false } : item)));
  for (const item of closing) item.onClose?.(opts?.isCleanup);
}

/** Deletes the closed entries, of `id` alone when given: the exit ended, or a breakpoint change cut it short. */
export const dropClosed = <T extends Closable>(items: T[], id?: string) => items.filter((item) => item.open || (id !== undefined && item.id !== id));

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
