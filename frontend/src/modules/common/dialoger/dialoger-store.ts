// review:unreviewed

import type { ReactNode, RefObject } from 'react';
import { create } from 'zustand';
import { sheetLayerOf } from '~/modules/common/overlay/sheet-layer';
import { type CloseOptions, closeAndNotify, dropClosed, updateById } from '~/modules/common/overlay/store-helpers';
import { blurAndStashTrigger, type TriggerRef } from '~/modules/common/overlay/trigger-focus';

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
  open: boolean;
  drawerOnMobile: boolean;
  content: ReactNode;
  containerElement?: HTMLDivElement;
  layer: HTMLElement | null;
}

interface DialogStoreState {
  dialogs: InternalDialog[];

  create: (content: ReactNode, data: DialogData) => string | number;
  update: (id: number | string, updates: Partial<InternalDialog>) => void;
  /** Closes the dialog: it plays its exit before its entry goes. */
  remove: (id: number | string, opts?: CloseOptions) => void;
  removeAll: (opts?: CloseOptions) => void;
  /** Deletes the closed entries, of `id` alone when given. */
  drop: (id?: number | string) => void;
  /** An open dialog: a closing one is not found. */
  get: (id: number | string) => InternalDialog | undefined;
  scrollToTop: (id: number | string) => void;
}

export const useDialoger = create<DialogStoreState>((set, get) => ({
  dialogs: [],

  create: (content, data) => {
    blurAndStashTrigger();

    const drawerOnMobile = data.drawerOnMobile ?? (data.layout !== 'search' && data.layout !== 'page');
    const containerElement = data.container?.ref.current ?? undefined;
    const layer = data.layout === 'dock' ? sheetLayerOf(data.triggerRef.current) : null;

    set((state) => ({
      dialogs: [
        ...state.dialogs.filter((dialog) => dialog.id !== data.id),
        { ...data, open: true, drawerOnMobile, content, containerElement, layer },
      ],
    }));

    return data.id;
  },

  update: (id, updates) => set((state) => ({ dialogs: updateById(state.dialogs, id, updates) })),

  remove: (id, opts) => {
    const { dialogs } = get();
    closeAndNotify(
      (next) => set({ dialogs: next }),
      dialogs,
      dialogs.filter((dialog) => dialog.id === id),
      opts,
    );
  },

  removeAll: (opts) => {
    const { dialogs } = get();
    closeAndNotify((next) => set({ dialogs: next }), dialogs, dialogs, opts);
  },

  drop: (id) => set((state) => ({ dialogs: dropClosed(state.dialogs, id) })),

  get: (id) => get().dialogs.find((dialog) => dialog.id === id && dialog.open),

  scrollToTop: (id) => document.getElementById(String(id))?.closest('[data-slot="dialog-viewport"]')?.scrollTo({ top: 0 }),
}));

export { useDialoger as dialoger };
