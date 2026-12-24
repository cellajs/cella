// review:unreviewed

import type { ReactNode } from 'react';
import { create } from 'zustand';
import { type CloseOptions, closeAndNotify, dropClosed, type OverlayOnClose, updateById } from '~/modules/common/overlay/store-helpers';
import { blurAndStashTrigger, type TriggerRef } from '~/modules/common/overlay/trigger-focus';

export interface DropdownData {
  id: string;
  triggerRef: TriggerRef;
  /** 'menu' is Base UI's Menu with arrow keys and typeahead; 'panel' (default) is a Popover with a focus trap. */
  kind?: 'menu' | 'panel';
  align?: 'start' | 'center' | 'end';
  /** States what the dropdown acts on, above its rows in the mobile drawer; the desktop popup shows none. */
  lead?: ReactNode;
  /** For the desktop popup alone. */
  popupClassName?: string;
  /** Skips the 300 ms guard against the click that just closed it, for an opener without a click. */
  programmatic?: boolean;
  /** Also runs when another dropdown replaces this one. */
  onClose?: OverlayOnClose;
}

export interface InternalDropdown extends DropdownData {
  open: boolean;
  kind: 'menu' | 'panel';
  align: 'start' | 'center' | 'end';
  content: ReactNode;
  history: ReactNode[];
  trigger: HTMLElement;
  triggerLabel?: string;
  /** New per open: the popup mounts afresh at its trigger. */
  key: number;
}

const doneShownMs = 1400;

interface DropdownerStoreState {
  /** At most one is open; the others play their exit. */
  dropdowns: InternalDropdown[];
  lastRemovedTrigger: HTMLElement | null;
  lastRemovedAt: number;
  done: { trigger: HTMLElement; label: string; open: boolean; key: number } | null;

  /** Opens `content` in place of the open dropdown; a second open from the same trigger closes it. */
  create: (content: ReactNode, data: DropdownData) => string;
  update: (id: string, updates: Partial<InternalDropdown>) => void;
  /** Shows `content` in the open dropdown; `back` returns to the content it replaced. */
  push: (content: ReactNode) => void;
  back: () => void;
  remove: (id: string, opts?: CloseOptions) => void;
  removeAll: (opts?: CloseOptions) => void;
  /**
   * Closes the dropdown after its action worked; the trigger shows a check and a `label` tip for a moment.
   * The tip is announced: a copy in the menu goes through `DropdownCopyItem`, whose clipboard write announces nothing.
   */
  complete: (label: string) => void;
  drop: (id?: string) => void;
  get: (id: string) => InternalDropdown | undefined;
}

const findOpen = (dropdowns: InternalDropdown[]) => dropdowns.find((dropdown) => dropdown.open);

/** Takes `data-dropdowner-active` off the open dropdown's trigger and remembers that trigger for the guard in `create`. */
function releaseTrigger(dropdowns: InternalDropdown[]) {
  const trigger = findOpen(dropdowns)?.trigger ?? null;
  trigger?.removeAttribute('data-dropdowner-active');
  return { lastRemovedTrigger: trigger, lastRemovedAt: Date.now() };
}

let openCount = 0;
let doneTimer: ReturnType<typeof setTimeout> | undefined;

function endDone() {
  clearTimeout(doneTimer);
  const { done } = useDropdowner.getState();
  if (!done?.open) return;
  done.trigger.removeAttribute('data-dropdowner-done');
  useDropdowner.setState({ done: { ...done, open: false } });
}

function showDone(trigger: HTMLElement, label: string) {
  endDone();
  trigger.setAttribute('data-dropdowner-done', '');
  useDropdowner.setState({ done: { trigger, label, open: true, key: Date.now() } });
  doneTimer = setTimeout(endDone, doneShownMs);
}

export const useDropdowner = create<DropdownerStoreState>((set, get) => ({
  dropdowns: [],
  lastRemovedTrigger: null,
  lastRemovedAt: 0,
  done: null,

  create: (content, data) => {
    const trigger = data.triggerRef.current;
    if (!trigger) throw new Error(`Dropdown ${data.id} opens with an empty trigger ref`);

    endDone();

    const { dropdowns, lastRemovedTrigger, lastRemovedAt } = get();
    const current = findOpen(dropdowns);
    if (current?.trigger === trigger) {
      get().remove(current.id);
      return data.id;
    }
    if (!data.programmatic && lastRemovedTrigger === trigger && Date.now() - lastRemovedAt < 300) {
      set({ lastRemovedTrigger: null });
      return data.id;
    }

    blurAndStashTrigger();

    const kind = data.kind ?? 'panel';
    const align = data.align ?? 'start';
    const triggerLabel = trigger.getAttribute('aria-label') || trigger.textContent?.trim() || undefined;
    const closed = dropdowns.filter((dropdown) => dropdown.id !== data.id).map((dropdown) => ({ ...dropdown, open: false }));

    current?.trigger.removeAttribute('data-dropdowner-active');
    trigger.setAttribute('data-dropdowner-active', '');
    set({ dropdowns: [...closed, { ...data, open: true, kind, align, content, history: [], trigger, triggerLabel, key: ++openCount }] });
    current?.onClose?.();
    return data.id;
  },

  update: (id, updates) => set((state) => ({ dropdowns: updateById(state.dropdowns, id, updates) })),

  push: (content) => {
    const current = findOpen(get().dropdowns);
    if (current) get().update(current.id, { content, history: [...current.history, current.content] });
  },

  back: () => {
    const current = findOpen(get().dropdowns);
    if (!current?.history.length) return get().removeAll();

    get().update(current.id, { content: current.history.at(-1), history: current.history.slice(0, -1) });
  },

  remove: (id, opts) => {
    const { dropdowns } = get();
    closeAndNotify(
      (next) => set({ dropdowns: next, ...releaseTrigger(dropdowns) }),
      dropdowns,
      dropdowns.filter((dropdown) => dropdown.id === id),
      opts,
    );
  },

  removeAll: (opts) => {
    const { dropdowns } = get();
    closeAndNotify((next) => set({ dropdowns: next, ...releaseTrigger(dropdowns) }), dropdowns, dropdowns, opts);
  },

  complete: (label) => {
    const trigger = findOpen(get().dropdowns)?.trigger;
    get().removeAll();
    if (trigger) showDone(trigger, label);
  },

  drop: (id) => set((state) => ({ dropdowns: dropClosed(state.dropdowns, id) })),

  get: (id) => get().dropdowns.find((dropdown) => dropdown.id === id && dropdown.open),
}));

/** @public */
export const isDropdownOpen = () => !!findOpen(useDropdowner.getState().dropdowns);

let pressedWhileOpen = false;

/** Runs on each `pointerdown`, before an open dropdown closes on it. */
export const rememberPress = () => {
  pressedWhileOpen = isDropdownOpen();
};

/** True for a press that began with a dropdown open: it closes the dropdown alone, not the overlay under it. */
export const isDropdownPress = () => pressedWhileOpen;

export { useDropdowner as dropdowner };
