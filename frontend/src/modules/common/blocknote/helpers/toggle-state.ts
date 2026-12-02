import { defaultToggledState } from '@blocknote/core';

/** A toggle block's arrow, in the editor and in the static render alike. */
export const toggleButtonSelector = '.bn-toggle-frame > .bn-toggle-button';

/** The id of the toggle block an arrow belongs to; none for a block stored without one, which the static render writes as `null`. */
export const toggleBlockId = (button: Element): string | undefined => {
  const id = button.parentElement?.closest<HTMLElement>('[data-id]')?.dataset.id;
  return id && id !== 'null' ? id : undefined;
};

const listeners = new Set<() => void>();

// Storage can refuse a read or write (blocked site data, a full quota); a toggle then shows closed, which no render fails over.

/** Whether a toggle block is stored open: BlockNote's own per-browser state, which its editor reads when it draws the toggle. */
export const isToggleStoredOpen = (blockId: string): boolean => {
  try {
    return defaultToggledState.get({ id: blockId });
  } catch {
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
