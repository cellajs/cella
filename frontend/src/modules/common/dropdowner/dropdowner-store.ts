// review:unreviewed

import type { ReactNode } from 'react';
import { create } from 'zustand';
import { blurAndStashTrigger, type TriggerRef } from '~/modules/common/overlay/trigger-focus';

type DropdownKind = 'menu' | 'panel';

export type DropdownData = {
  id: string;
  triggerRef: TriggerRef;
  align?: 'start' | 'center' | 'end';
  /** Skips the 300 ms guard against the click that just closed it, for an opener without a click. */
  programmatic?: boolean;
  /** Names what the dropdown acts on, above its rows in the mobile drawer; the desktop popup shows none. */
  lead?: ReactNode;
  /** Runs once when the dropdown closes, also when another dropdown replaces it. */
  onClose?: () => void;
} & (
  | {
      /** 'menu' is Base UI's Menu with arrow keys and typeahead; 'panel' (default) is a Popover with a focus trap. */
      kind: 'menu';
      popupClassName?: string;
    }
  | { kind?: 'panel'; popupClassName?: never }
);

export type InternalDropdown = DropdownData & {
  key: number;
  trigger: HTMLElement;
  content: ReactNode;
  history: ReactNode[];
  triggerLabel?: string;
  align: 'start' | 'center' | 'end';
  kind: DropdownKind;
};

const doneDuration = 1400;

interface DropdownStoreState {
  dropdown: InternalDropdown | null;
  lastRemovedTrigger: HTMLElement | null;
  lastRemovedAt: number;
  done: { trigger: HTMLElement; label: string; open: boolean; key: number } | null;

  /** Opens `content` in place of the open dropdown; a second open from the same trigger closes it. */
  create: (content: ReactNode, data: DropdownData) => string;
  update: (updates: Partial<Omit<InternalDropdown, 'kind' | 'popupClassName'>>) => void;
  /** Shows `content` in the open dropdown; `back` returns to the content it replaced. */
  push: (content: ReactNode) => void;
  back: () => void;
  remove: () => void;
  /** Closes the dropdown after its action worked; the trigger shows a check and a `label` tip for a moment. */
  complete: (label: string) => void;
  get: () => InternalDropdown | null;
}

let doneTimer: ReturnType<typeof setTimeout> | undefined;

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
  lastRemovedTrigger: null,
  lastRemovedAt: 0,
  done: null,

  create: (content, data) => {
    const current = get().dropdown;
    const trigger = data.triggerRef.current;
    if (!trigger) throw new Error(`Dropdown ${data.id} opens with an empty trigger ref`);

    endDone();
    current?.trigger.removeAttribute('data-dropdowner-active');

    if (current?.trigger === trigger) {
      get().remove();
      return data.id;
    }

    if (!data.programmatic) {
      const { lastRemovedTrigger, lastRemovedAt } = get();
      if (lastRemovedTrigger === trigger && Date.now() - lastRemovedAt < 300) {
        set({ lastRemovedTrigger: null });
        return data.id;
      }
    }

    trigger.setAttribute('data-dropdowner-active', '');

    blurAndStashTrigger();

    const triggerLabel = trigger.getAttribute('aria-label') || trigger.textContent?.trim() || undefined;
    const withKind = data.kind === 'menu' ? data : { ...data, kind: 'panel' as const };
    set({ dropdown: { ...withKind, align: data.align ?? 'start', trigger, content, history: [], triggerLabel, key: Date.now() } });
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
    current?.trigger.removeAttribute('data-dropdowner-active');
    set({ dropdown: null, lastRemovedTrigger: current?.trigger ?? null, lastRemovedAt: Date.now() });
    current?.onClose?.();
  },

  complete: (label) => {
    const trigger = get().dropdown?.trigger;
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
