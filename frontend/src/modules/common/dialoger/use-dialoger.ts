import type { ReactNode, RefObject } from 'react';
import { create } from 'zustand';
import { blurAndStashTrigger, removeAndNotify, type TriggerRef, updateById, withDefaults } from '~/modules/common/overlay-store-helpers';
import { sheetLayerOf } from '~/modules/common/sheeter/sheet-layer';

export type { TriggerRef } from '~/modules/common/overlay-store-helpers';

export type DialogData = {
  id: number | string;
  triggerRef: TriggerRef;
  description?: ReactNode;
  drawerOnMobile?: boolean;
  /** Pinned to the top below `sm`; its content renders a `SearchDialogBar`, whose close X closes the dialog. */
  searchLayout?: boolean;
  /** Docks at the bottom of the sheet holding the trigger, else of the screen; the header has no close X. */
  dock?: 'bottom';
  outsideScroll?: boolean;
  /** Remove immediately on dismissal so externally owned open state cannot flash the dialog back. */
  instantClose?: boolean;
  className?: string;
  headerClassName?: string;
  container?: {
    ref: RefObject<HTMLDivElement | null>;
    /** Dims the page, or the sheet the dialog is in, through the spotlight; a backdrop click closes the dialog. */
    overlay?: boolean;
  };
  title?: ReactNode;
  titleContent?: ReactNode;
  onClose?: (isCleanup?: boolean) => void;
  /** Asked on a user's dismissal; true keeps the dialog open. */
  keepOpen?: () => boolean;
};

export type InternalDialog = DialogData & { open?: boolean; content: ReactNode; containerElement?: HTMLDivElement; layer: HTMLElement | null };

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

    const defaults = { drawerOnMobile: true, open: true };
    const containerElement = data.container?.ref.current ?? undefined;
    const layer = data.dock ? sheetLayerOf(data.triggerRef.current) : null;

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
