// review status:unreviewed

import { defaultToggledState } from '@blocknote/core';
import { findMatchRanges } from 'shared/utils/text-match';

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
    // Storage can refuse access (blocked site data, a full quota): the toggle shows closed and no render fails
    return false;
  }
};

/** Stores a toggle's state like the editor's arrow does, and tells the static renders in this tab. */
export const storeToggleOpen = (blockId: string, open: boolean) => {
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
export const subscribeToggleStates = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

const hidesMatch = (button: Element, terms: string[]) => {
  if (!terms.length) return false;
  const children = button.parentElement?.querySelector(`:scope > ${toggleSlot}`);
  return !!children && findMatchRanges(children.textContent ?? '', terms).length > 0;
};

/** Opens a static render's toggles that are stored open or hide a match the reader has not closed (`dismissed`). */
export const showToggles = (container: Element, { terms, dismissed }: { terms: string[]; dismissed: Set<string> }) => {
  for (const button of container.querySelectorAll(toggleButtonSelector)) {
    const blockId = toggleBlockId(button);
    if (!blockId) continue;
    const open = isToggleStoredOpen(blockId) || (!dismissed.has(blockId) && hidesMatch(button, terms));
    button.setAttribute('aria-expanded', String(open));
  }
};

/** Ids of the toggles around `target` that show open only for a match while stored closed. */
export const openedByMatch = (target: Element): string[] => {
  const ids: string[] = [];
  for (let group = target.closest(toggleChildrenSelector); group; group = group.parentElement?.closest(toggleChildrenSelector) ?? null) {
    const button = group.closest(toggleFrame)?.querySelector(`:scope > ${toggleArrow}`);
    const blockId = button ? toggleBlockId(button) : undefined;
    if (button && blockId && button.getAttribute('aria-expanded') === 'true' && !isToggleStoredOpen(blockId)) ids.push(blockId);
  }
  return ids;
};
