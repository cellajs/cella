// review:unreviewed

import type { RefObject } from 'react';
import { isTouchInteraction } from '~/lib/input-modality';

/** Element focus returns to on close, read at close time: the ref may resolve to a later DOM node. */
export type TriggerRef = RefObject<HTMLElement | null>;

/** The last focused button or link, which overlay stores set before they blur it, for focus restoration. */
export const lastTriggerRef: { current: HTMLButtonElement | HTMLAnchorElement | null } = { current: null };

/** Blurs the focused element and stashes it when it is a button or link: a modal sets aria-hidden on its ancestors. */
export function blurAndStashTrigger() {
  const active = document.activeElement;
  if (active instanceof HTMLButtonElement || active instanceof HTMLAnchorElement) lastTriggerRef.current = active;
  if (active instanceof HTMLElement) active.blur();
}

/** On touch, focus the popup like Base UI's touch default, which an overlay opened from code does not get. */
export const touchInitialFocus = (popupRef: RefObject<HTMLElement | null>) =>
  isTouchInteraction() ? popupRef.current : (popupRef.current?.querySelector<HTMLElement>('[data-autofocus]') ?? true);

/** Resolved once the exit ends: a trigger inside a grid is replaced by a new node when cell edit mode ends. */
export function finalFocusFor(triggerRef: TriggerRef, popupId: string) {
  const active = document.activeElement;
  if (active && active !== document.body && !document.getElementById(popupId)?.contains(active)) return false;
  return triggerRef.current ?? true;
}
