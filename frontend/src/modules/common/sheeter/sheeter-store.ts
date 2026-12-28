// review:unreviewed

import type { ReactNode } from 'react';
import { create } from 'zustand';
import { type CloseOptions, closeAndNotify, dropClosed, type OverlayOnClose, updateById } from '~/modules/common/overlay/store-helpers';
import { blurAndStashTrigger, type TriggerRef } from '~/modules/common/overlay/trigger-focus';

export interface SheetData {
  id: string;
  triggerRef: TriggerRef;
  side: 'bottom' | 'top' | 'right' | 'left';
  title?: ReactNode;
  titleHidden?: boolean;
  /** After the title, outside the sheet's accessible name. */
  titleAside?: ReactNode;
  description?: ReactNode;
  className?: string;
  /** A new key fades the old content out and the new content in. */
  contentKey?: string;
  // From `sm` up the sheet reads these five; the drawer below `sm` ignores them
  closeSheetOnEsc?: boolean;
  modal?: boolean | 'trap-focus';
  disablePointerDismissal?: boolean;
  /** Keeps the page beside the sheet usable: no modal, no outside-press close, and a route change keeps it. */
  pinned?: boolean;
  /** Keeps the content mounted while the sheet is closed, until an update clears it. */
  keepMounted?: boolean;
  /** A function decides per target pathname; by default a route change closes the sheet. */
  keepOnRouteChange?: boolean | ((pathname: string) => boolean);
  onClose?: OverlayOnClose;
}

export interface InternalSheet extends SheetData {
  open: boolean;
  modal: boolean | 'trap-focus';
  closeSheetOnEsc: boolean;
  content: ReactNode;
}

const withSheetDefaults = (data: SheetData) => ({ ...data, modal: data.modal ?? true, closeSheetOnEsc: data.closeSheetOnEsc ?? true });

interface SheeterStoreState {
  sheets: InternalSheet[];

  /** Opens `content` as the top sheet, in place of an open sheet with the same id. */
  create: (content: ReactNode, data: SheetData) => string;
  /** Mounts `content` in a closed `keepMounted` sheet, or keeps the content of the sheet with this id mounted. */
  mount: (content: ReactNode, data: SheetData) => void;
  /** Updates the open sheet with this id where it is, else opens it; an option passed as undefined is cleared. */
  replace: (content: ReactNode, data: SheetData) => string;
  update: (id: string, updates: Partial<InternalSheet>) => void;
  remove: (id: string, opts?: CloseOptions) => void;
  removeAll: (opts?: CloseOptions) => void;
  removeOnRouteChange: (pathname: string) => void;
  drop: (id?: string) => void;
  get: (id: string) => InternalSheet | undefined;
}

export const useSheeter = create<SheeterStoreState>((set, get) => ({
  sheets: [],

  create: (content, data) => {
    blurAndStashTrigger();

    set((state) => ({
      sheets: [...state.sheets.filter((sheet) => sheet.id !== data.id), { ...withSheetDefaults(data), open: true, content }],
    }));
    return data.id;
  },

  mount: (content, data) => {
    if (get().sheets.some((sheet) => sheet.id === data.id)) return get().update(data.id, { keepMounted: true });
    set((state) => ({ sheets: [...state.sheets, { ...withSheetDefaults(data), open: false, keepMounted: true, content }] }));
  },

  replace: (content, data) => {
    if (!get().get(data.id)) return get().create(content, data);

    set((state) => ({ sheets: updateById(state.sheets, data.id, { ...withSheetDefaults(data), content }) }));
    return data.id;
  },

  update: (id, updates) => set((state) => ({ sheets: updateById(state.sheets, id, updates) })),

  remove: (id, opts) => {
    const { sheets } = get();
    closeAndNotify(
      (next) => set({ sheets: next }),
      sheets,
      sheets.filter((sheet) => sheet.id === id),
      opts,
    );
  },

  removeAll: (opts) => {
    const { sheets } = get();
    closeAndNotify((next) => set({ sheets: next }), sheets, sheets, opts);
  },

  removeOnRouteChange: (pathname) => {
    const { sheets } = get();
    const keeps = ({ pinned, keepOnRouteChange }: InternalSheet) =>
      pinned || (typeof keepOnRouteChange === 'function' ? keepOnRouteChange(pathname) : !!keepOnRouteChange);
    closeAndNotify(
      (next) => set({ sheets: next }),
      sheets,
      sheets.filter((sheet) => !keeps(sheet)),
      { isCleanup: true },
    );
  },

  drop: (id) => set((state) => ({ sheets: dropClosed(state.sheets, id) })),

  get: (id) => get().sheets.find((sheet) => sheet.id === id && sheet.open),
}));

export { useSheeter as sheeter };
