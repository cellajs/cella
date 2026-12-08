import type { ReactNode } from 'react';
import { create } from 'zustand';
import { type TriggerRef, withDefaults } from '~/modules/common/overlay-store-helpers';

type DropdownKind = 'menu' | 'panel';

export type DropdownData = {
  id: number | string;
  triggerId: string;
  triggerRef: TriggerRef;
  align?: 'start' | 'center' | 'end';
  /** 'menu' is Base UI's Menu with arrow keys and typeahead; 'panel' (default) is a Popover with a focus trap. */
  kind?: DropdownKind;
  /** Bypass the 300ms "reopen with same triggerId" guard, for openers with no click to debounce. */
  programmatic?: boolean;
  /** Merged onto a 'menu' popup only. */
  popupClassName?: string;
  /** Names what the dropdown acts on, above its rows in the mobile drawer; the desktop popup shows none. */
  lead?: ReactNode;
  /** Runs once when the dropdown closes, also when another dropdown replaces it. */
  onClose?: () => void;
};

export type InternalDropdown = DropdownData & {
  key: number;
  content: ReactNode;
  /** Contents `push` replaced, newest last; `back` returns to the newest. */
  history: ReactNode[];
  /** The trigger's accessible name, read at open time. */
  triggerLabel?: string;
  align: 'start' | 'center' | 'end';
  kind: DropdownKind;
};

/** How long a trigger shows its done mark, in ms. */
const doneDuration = 1400;

interface DropdownStoreState {
  dropdown: InternalDropdown | null;
  lastRemovedTriggerId: string | null;
  lastRemovedAt: number;
  /** The trigger and confirmation label of a dropdown action that worked, e.g. a copy. */
  done: { trigger: HTMLElement; label: string; open: boolean; key: number } | null;

  create: (content: ReactNode, data: DropdownData) => string | number;
  update: (updates: Partial<InternalDropdown>) => void;
  /** Shows `content` in the open dropdown; `back` returns to the content it replaced. */
  push: (content: ReactNode) => void;
  back: () => void;
  remove: () => void;
  /** Closes the dropdown after its action worked; the trigger shows a check and a `label` tip for a moment. */
  complete: (label: string) => void;
  get: () => InternalDropdown | null;
}

let doneTimer: ReturnType<typeof setTimeout> | undefined;

/** Keeps `done` with `open: false`: the tip animates out from its trigger. */
function endDone() {
  clearTimeout(doneTimer);
  const { done } = useDropdowner.getState();
  if (!done?.open) return;
  done.trigger.removeAttribute('data-dropdowner-done');
  useDropdowner.setState({ done: { ...done, open: false } });
}

function markDone(trigger: HTMLElement, label: string) {
  endDone();
  trigger.setAttribute('data-dropdowner-done', '');
  useDropdowner.setState({ done: { trigger, label, open: true, key: Date.now() } });
  doneTimer = setTimeout(endDone, doneDuration);
}

export const useDropdowner = create<DropdownStoreState>((set, get) => ({
  dropdown: null,
  lastRemovedTriggerId: null,
  lastRemovedAt: 0,
  done: null,

  create: (content, data) => {
    const current = get().dropdown;

    endDone();
    current?.triggerRef.current?.removeAttribute('data-dropdowner-active');

    if (current?.triggerId === data.triggerId) {
      get().remove();
      return data.id;
    }

    // Suppress click-trigger reopen races immediately after dismissal
    if (!data.programmatic) {
      const { lastRemovedTriggerId, lastRemovedAt } = get();
      if (lastRemovedTriggerId === data.triggerId && Date.now() - lastRemovedAt < 300) {
        set({ lastRemovedTriggerId: null });
        return data.id;
      }
    }

    data.triggerRef.current?.setAttribute('data-dropdowner-active', '');

    // Blur active element to prevent aria-hidden conflict when modal sets aria-hidden on ancestors
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();

    const defaults: Pick<InternalDropdown, 'align' | 'kind'> = { align: 'start', kind: 'panel' };
    const trigger = data.triggerRef.current;
    const triggerLabel = trigger?.getAttribute('aria-label') || trigger?.textContent?.trim() || undefined;
    set({ dropdown: { ...withDefaults(defaults, data), content, history: [], triggerLabel, key: Date.now() } });
    current?.onClose?.();

    return data.id;
  },

  update: (updates) => {
    const current = get().dropdown;
    if (!current) return;

    set({ dropdown: { ...current, ...updates } });
  },

  push: (content) => {
    const current = get().dropdown;
    if (!current) return;

    set({ dropdown: { ...current, content, history: [...current.history, current.content] } });
  },

  back: () => {
    const current = get().dropdown;
    if (!current?.history.length) return get().remove();

    set({ dropdown: { ...current, content: current.history.at(-1), history: current.history.slice(0, -1) } });
  },

  remove: () => {
    const current = get().dropdown;
    current?.triggerRef.current?.removeAttribute('data-dropdowner-active');
    set({ dropdown: null, lastRemovedTriggerId: current?.triggerId ?? null, lastRemovedAt: Date.now() });
    current?.onClose?.();
  },

  complete: (label) => {
    const trigger = get().dropdown?.triggerRef.current;
    get().remove();
    if (trigger) markDone(trigger, label);
  },

  get: () => get().dropdown,
}));

export function removeIfCurrent(key: number) {
  if (useDropdowner.getState().dropdown?.key === key) useDropdowner.getState().remove();
}

export function backIfCurrent(key: number) {
  if (useDropdowner.getState().dropdown?.key === key) useDropdowner.getState().back();
}

/** While a dropdown is open, an overlay under it ignores outside presses: they belong to the dropdown. */
export const isDropdownOpen = () => !!useDropdowner.getState().dropdown;

export { useDropdowner as dropdowner };
