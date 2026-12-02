import { defaultToggledState } from '@blocknote/core';
import { findMatchRanges } from 'shared/utils/text-match';

// BlockNote's toggle: a frame holds the arrow and a slot with the nested blocks.
const toggleFrame = '.bn-toggle-frame';
const toggleArrow = '.bn-toggle-button';
const toggleSlot = '.bn-toggle-slot > .bn-block-group';

/** A toggle block's arrow, in the editor and in the static render alike. */
export const toggleButtonSelector = `${toggleFrame} > ${toggleArrow}`;
const toggleChildrenSelector = `${toggleFrame} > ${toggleSlot}`;

/** The id of the toggle block an arrow belongs to; none for a block stored without one, which the static render writes as `null`. */
export const toggleBlockId = (button: Element): string | undefined => {
  const id = button.parentElement?.closest<HTMLElement>('[data-id]')?.dataset.id;
  return id && id !== 'null' ? id : undefined;
};

const listeners = new Set<() => void>();

/** Whether a toggle block is stored open: BlockNote's own per-browser state, which its editor reads when it draws the toggle. */
export const isToggleStoredOpen = (blockId: string): boolean => {
  try {
    return defaultToggledState.get({ id: blockId });
  } catch {
    // Storage can refuse a read or write (blocked site data, a full quota); a toggle then shows closed, which no render fails over.
    return false;
  }
};

/** Stores a toggle block open or closed as the editor's own arrow does, and tells the static renders in this tab. */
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

/** Calls `listener` when a stored toggle state may have changed, in this tab or another. Returns the unsubscribe. */
export const subscribeToggleStates = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
};

/** Whether a toggle's children hold a match for the terms: closed, it would hide one. */
const hidesMatch = (button: Element, terms: string[]) => {
  if (!terms.length) return false;
  const children = button.parentElement?.querySelector(`:scope > ${toggleSlot}`);
  return !!children && findMatchRanges(children.textContent ?? '', terms).length > 0;
};

/** Shows each toggle of a static render open when stored open, or when it hides a match the reader has not closed (`dismissed`). */
export const showToggles = (container: Element, { terms, dismissed }: { terms: string[]; dismissed: Set<string> }) => {
  for (const button of container.querySelectorAll(toggleButtonSelector)) {
    const blockId = toggleBlockId(button);
    if (!blockId) continue;
    const open = isToggleStoredOpen(blockId) || (!dismissed.has(blockId) && hidesMatch(button, terms));
    button.setAttribute('aria-expanded', String(open));
  }
};

/** The toggles around a target that show open for a match alone, stored closed. */
export const openedByMatch = (target: Element): string[] => {
  const ids: string[] = [];
  for (let group = target.closest(toggleChildrenSelector); group; group = group.parentElement?.closest(toggleChildrenSelector) ?? null) {
    const button = group.closest(toggleFrame)?.querySelector(`:scope > ${toggleArrow}`);
    const blockId = button ? toggleBlockId(button) : undefined;
    if (button && blockId && button.getAttribute('aria-expanded') === 'true' && !isToggleStoredOpen(blockId)) ids.push(blockId);
  }
  return ids;
};
