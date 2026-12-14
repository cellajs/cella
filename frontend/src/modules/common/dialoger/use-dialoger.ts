// review:unreviewed

import type { ReactNode, RefObject } from 'react';
import { create } from 'zustand';
import { blurAndStashTrigger, removeAndNotify, type TriggerRef, updateById, withDefaults } from '~/modules/common/overlay-store-helpers';
import { sheetLayerOf } from '~/modules/common/sheeter/sheet-layer';

export type { TriggerRef } from '~/modules/common/overlay-store-helpers';

export interface DialogData {
  id: number | string;
  triggerRef: TriggerRef;
  description?: ReactNode;
  /** Below `sm` a bottom drawer; defaults to true unless the layout is `search` or `page`. */
  drawerOnMobile?: boolean;
  /**
   * `search` shows no header, and below `sm` pins its content's `SearchDialogBar`, whose X closes it, to the top.
   * `page` scrolls a tall dialog through the viewport. `dock` docks at the bottom of the sheet holding the trigger,
   * else of the screen, without a close X.
   */
  layout?: 'search' | 'page' | 'dock';
  className?: string;
  container?: {
    ref: RefObject<HTMLDivElement | null>;
    /** Dims the page, or the sheet the dialog is in, through the spotlight; a backdrop click closes the dialog. */
    overlay?: boolean;
  };
  title?: ReactNode;
  /** Names the dialog for assistive technology alone: the header and its close X stay out of view. */
  titleHidden?: boolean;
  onClose?: (isCleanup?: boolean) => void;
  /** Asked on a user's dismissal; true keeps the dialog open. */
  keepOpen?: () => boolean;
}

export interface InternalDialog extends DialogData {
  open?: boolean;
  content: ReactNode;
  containerElement?: HTMLDivElement;
  layer: HTMLElement | null;
}

interface DialogStoreState {
  dialogs: InternalDialog[];

  create: (content: ReactNode, data: DialogData) => string | number;
  update: (id: number | string, updates: Partial<InternalDialog>) => void;
  /** The entry stays for its exit animation until `remove`. */
  hide: (id: number | string) => void;
  remove: (id?: number | string, opts?: { isCleanup?: boolean }) => void;
  get: (id: number | string) => InternalDialog | undefined;
  scrollToTop: (id: number | string) => void;
}

export const useDialoger = create<DialogStoreState>((set, get) => ({
  dialogs: [],

  create: (content, data) => {
    blurAndStashTrigger();

    const defaults = { drawerOnMobile: data.layout !== 'search' && data.layout !== 'page', open: true };
    const containerElement = data.container?.ref.current ?? undefined;
    const layer = data.layout === 'dock' ? sheetLayerOf(data.triggerRef.current) : null;

    set((state) => ({
      dialogs: [...state.dialogs.filter((dialog) => dialog.id !== data.id), { ...withDefaults(defaults, data), content, containerElement, layer }],
    }));

    return data.id;
  },

  update: (id, updates) => set((state) => ({ dialogs: updateById(state.dialogs, id, updates) })),

  hide: (id) => {
    const onClose = get().get(id)?.onClose;
    set((state) => ({ dialogs: updateById(state.dialogs, id, { open: false, onClose: undefined }) }));
    onClose?.();
  },

  remove: (id, opts) => {
    const { dialogs } = get();
    const toRemove = id === undefined ? dialogs : dialogs.filter((dialog) => dialog.id === id);
    removeAndNotify((remaining) => set({ dialogs: remaining }), dialogs, toRemove, opts);
  },

  get: (id) => get().dialogs.find((dialog) => dialog.id === id),

  scrollToTop: (id) => document.getElementById(String(id))?.closest('[data-slot="dialog-viewport"]')?.scrollTo({ top: 0 }),
}));

export { useDialoger as dialoger };
