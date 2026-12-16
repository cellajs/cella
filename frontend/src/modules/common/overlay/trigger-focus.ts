// review:unreviewed

import type { RefObject } from 'react';
import { isTouchInteraction } from '~/lib/input-modality';

/** Element focus returns to on close, read at close time: the ref may resolve to a later DOM node. */
export type TriggerRef = RefObject<HTMLElement | null>;

/** The last button or link focused before an overlay opened, for an overlay without a trigger of its own. */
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

/** Call it once the exit ends: a grid can replace its trigger's node. False leaves focus that moved outside the popup. */
export function finalFocusFor(triggerRef: TriggerRef, popupId: string) {
  const active = document.activeElement;
  if (active && active !== document.body && !document.getElementById(popupId)?.contains(active)) return false;
  return triggerRef.current ?? true;
}

/** For a phone's drawer. Touch keeps Base UI's default: focusing a trigger out of view would scroll the page under the finger. */
export const drawerFinalFocusFor = (triggerRef: TriggerRef, popupId: string) => isTouchInteraction() || finalFocusFor(triggerRef, popupId);
