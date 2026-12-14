// review:unreviewed

import { type RefObject, useEffect, useEffectEvent, useRef } from 'react';
import { asRecord } from 'shared/utils/as-record';
import { useUIStore } from '~/modules/ui/ui-store';
import { getRouter } from '~/routes/-router-instance';
import { fallbackContentRef } from '~/utils/fallback-content-ref';
import { isTouchInteraction } from '~/utils/input-modality';

/** Element focus returns to on close, read at close time: the ref may resolve to a later DOM node. */
export type TriggerRef = RefObject<HTMLElement | null>;

interface Closable {
  onClose?: (isCleanup?: boolean) => void;
}

/** `onOpenChange` details of a store overlay, which has no Base UI trigger: Base UI reports only its closes. */
export interface OverlayCloseDetails {
  reason: string;
  event?: Event;
  cancel: () => void;
  allowPropagation: () => void;
}

/** An option set to undefined keeps its default. */
export function withDefaults<D extends object, T extends object>(defaults: D, data: T): D & T {
  const merged = { ...asRecord(defaults) };
  for (const [key, value] of Object.entries(data)) if (value !== undefined) merged[key] = value;
  return merged as D & T;
}

export const updateById = <T extends { id: unknown }>(items: T[], id: T['id'], updates: Partial<T>): T[] =>
  items.map((item) => (item.id === id ? { ...item, ...updates } : item));

/** Blurs the focused trigger: a modal sets aria-hidden on its ancestors. */
export function blurAndStashTrigger() {
  const active = document.activeElement;
  if (!(active instanceof HTMLButtonElement || active instanceof HTMLAnchorElement)) return;
  fallbackContentRef.current = active;
  active.blur();
}

/** The store commits before any `onClose`: a callback that navigates inside set() would render a stale frame. */
export function removeAndNotify<T extends Closable>(commit: (remaining: T[]) => void, items: T[], toRemove: T[], opts?: { isCleanup?: boolean }) {
  if (!toRemove.length) return;
  commit(items.filter((item) => !toRemove.includes(item)));
  for (const item of toRemove) item.onClose?.(opts?.isCleanup);
}

/** On touch, focus the popup like Base UI's touch default, which an overlay opened from code does not get. */
export const touchInitialFocus = (popupRef: RefObject<HTMLElement | null>) =>
  isTouchInteraction() ? popupRef.current : (popupRef.current?.querySelector<HTMLElement>('[data-autofocus]') ?? true);

/** Resolved once the exit ends: a trigger inside a grid is replaced by a new node when cell edit mode ends. */
export function finalFocusFor(triggerRef: TriggerRef | undefined, popupId: string) {
  if (!triggerRef) return true;
  const active = document.activeElement;
  if (active && active !== document.body && !document.getElementById(popupId)?.contains(active)) return false;
  return triggerRef.current ?? true;
}

/** Lets a user-dismissed overlay play its exit before removal; pass `onOpenChangeComplete` to the Base UI root. */
export function useRemoveAfterExit(hide: () => void, remove: () => void) {
  const pendingRemovalRef = useRef(false);
  const removeOnUnmount = useEffectEvent(remove);

  // Unmounting mid-exit (e.g. a breakpoint switch remounts the overlay) must not strand the closed entry.
  useEffect(
    () => () => {
      if (pendingRemovalRef.current) removeOnUnmount();
    },
    [],
  );

  const close = () => {
    pendingRemovalRef.current = true;
    hide();
  };

  const onOpenChangeComplete = (isOpen: boolean) => {
    if (isOpen) pendingRemovalRef.current = false;
    else if (pendingRemovalRef.current) {
      pendingRemovalRef.current = false;
      remove();
    }
  };

  return { close, onOpenChangeComplete };
}

export function useOverlayLock(source: string, active: boolean) {
  const lockUI = useUIStore((state) => state.lockUI);
  const unlockUI = useUIStore((state) => state.unlockUI);

  useEffect(() => {
    if (!active) return;
    lockUI(source);
    return () => unlockUI(source);
  }, [active]);
}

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
