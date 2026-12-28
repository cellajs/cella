// review:unreviewed

import { defaultToggledState } from '@blocknote/core';
import { type MouseEvent, type RefObject, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import type { TextFold } from 'shared/utils/text-match';
import { useMatchFold, useMatchTerms } from '~/modules/common/match-highlight/match-terms';

// BlockNote's toggle: a frame holds the arrow and a slot with the nested blocks.
const toggleFrame = '.bn-toggle-frame';
const toggleArrow = '.bn-toggle-button';
const toggleSlot = '.bn-toggle-slot > .bn-block-group';

/** A toggle block's arrow, in the editor and in the static render alike. */
export const toggleButtonSelector = `${toggleFrame} > ${toggleArrow}`;
const toggleChildrenSelector = `${toggleFrame} > ${toggleSlot}`;

/** Undefined for a block stored without an id, which the static render writes as `null`. */
export const toggleBlockId = (button: Element): string | undefined => {
  const id = button.parentElement?.closest<HTMLElement>('[data-id]')?.dataset.id;
  return id && id !== 'null' ? id : undefined;
};

const listeners = new Set<() => void>();

/** Whether a toggle block is stored open, in BlockNote's per-browser state that its editor reads. */
export const isToggleStoredOpen = (blockId: string): boolean => {
  try {
    return defaultToggledState.get({ id: blockId });
  } catch {
    // Storage can reject access (blocked site data, a full quota): the toggle shows closed and no render fails
    return false;
  }
};

/** Stores a toggle's state like the editor's arrow does, and tells the static renders in this tab. */
const storeToggleOpen = (blockId: string, open: boolean) => {
  try {
    defaultToggledState.set({ id: blockId }, open);
  } catch {}
  notifyToggleStates();
};

/** Tells the static renders in this tab that a stored toggle state changed: a write here fires no `storage` event. */
export const notifyToggleStates = () => {
  for (const listener of listeners) listener();
};

/** Calls `listener` when a stored toggle state may have changed, in this tab or another. */
const subscribeToggleStates = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

const hidesMatch = (button: Element, terms: string[], fold: TextFold) => {
  if (!terms.length) return false;
  const text = fold(button.parentElement?.querySelector(`:scope > ${toggleSlot}`)?.textContent ?? '');
  return terms.some((term) => text.includes(term));
};

/** Opens a static render's toggles that are stored open or hide a match the reader has not closed (`dismissed`). */
const showToggles = (container: Element, { terms, fold, dismissed }: { terms: string[]; fold: TextFold; dismissed: Set<string> }) => {
  for (const button of container.querySelectorAll(toggleButtonSelector)) {
    const blockId = toggleBlockId(button);
    if (!blockId) continue;
    const open = isToggleStoredOpen(blockId) || (!dismissed.has(blockId) && hidesMatch(button, terms, fold));
    button.setAttribute('aria-expanded', String(open));
  }
};

/** Ids of the toggles around `target` that show open only for a match while stored closed. */
const openedByMatch = (target: Element): string[] => {
  const ids: string[] = [];
  for (let group = target.closest(toggleChildrenSelector); group; group = group.parentElement?.closest(toggleChildrenSelector) ?? null) {
    const button = group.closest(toggleFrame)?.querySelector(`:scope > ${toggleArrow}`);
    const blockId = button ? toggleBlockId(button) : undefined;
    if (button && blockId && button.getAttribute('aria-expanded') === 'true' && !isToggleStoredOpen(blockId)) ids.push(blockId);
  }
  return ids;
};

/**
 * The static render's twin of BlockNote's toggle arrow: its toggles show their stored state, or open for a match.
 * With `enabled` false, every toggle stays as the HTML draws it: open.
 */
export function useStaticToggles(containerRef: RefObject<HTMLDivElement | null>, html: string, enabled: boolean) {
  const terms = useMatchTerms();
  const fold = useMatchFold();
  const termsKey = terms.join(' ');
  // Ids of toggles the reader closed while the current terms held them open for a match.
  const dismissedRef = useRef({ termsKey, ids: new Set<string>() });

  const applyToggles = useEffectEvent(() => {
    if (!containerRef.current || !enabled) return;
    if (dismissedRef.current.termsKey !== termsKey) dismissedRef.current = { termsKey, ids: new Set() };
    showToggles(containerRef.current, { terms, fold, dismissed: dismissedRef.current.ids });
  });
  // The HTML draws every toggle open: each takes its state before the browser paints the commit that set the HTML.
  useLayoutEffect(() => applyToggles(), [html, termsKey, enabled]);
  useEffect(() => subscribeToggleStates(() => applyToggles()), []);

  /** True when the click was on a toggle's arrow. */
  const onClick = (event: MouseEvent, target: Element) => {
    if (!enabled) return false;
    const button = target.closest(toggleButtonSelector);
    const blockId = button ? toggleBlockId(button) : undefined;
    if (!button || !blockId) {
      // Content a match revealed stays open once clicked into: an editor the click starts shows it at the same place.
      for (const openedId of openedByMatch(target)) storeToggleOpen(openedId, true);
      return false;
    }
    // The arrow only opens or closes its toggle: nothing around it (editing, a card, the preview) takes the click.
    event.stopPropagation();
    const open = button.getAttribute('aria-expanded') !== 'true';
    if (open) dismissedRef.current.ids.delete(blockId);
    else dismissedRef.current.ids.add(blockId);
    storeToggleOpen(blockId, open);
    return true;
  };
  return { onClick };
}
