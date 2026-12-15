// review:unreviewed

import type { ReactNode } from 'react';
import { create } from 'zustand';
import { type CloseOptions, closeAndNotify, dropClosed, updateById } from '~/modules/common/overlay/store-helpers';
import { blurAndStashTrigger, type TriggerRef } from '~/modules/common/overlay/trigger-focus';

export interface SheetData {
  id: string;
  triggerRef: TriggerRef;
  side: 'bottom' | 'top' | 'right' | 'left';
  title?: ReactNode;
  /** Names the sheet for assistive technology alone: the header and its close X stay out of view. */
  titleHidden?: boolean;
  /** After the title, outside the sheet's accessible name. */
  titleAside?: ReactNode;
  description?: ReactNode;
  className?: string;
  // From `sm` up the sheet reads these four; the drawer below `sm` ignores them
  closeSheetOnEsc?: boolean;
  modal?: boolean | 'trap-focus';
  disablePointerDismissal?: boolean;
  /** Keeps the page beside the sheet usable: no modal, no outside-press close, and a route change keeps it. */
  pinned?: boolean;
  /** A function decides per target pathname; by default a route change closes the sheet. */
  keepOnRouteChange?: boolean | ((pathname: string) => boolean);
  /** A new key fades the old content out and the new content in. */
  contentKey?: string;
  onClose?: (isCleanup?: boolean) => void;
}

export interface InternalSheet extends SheetData {
  open: boolean;
  modal: boolean | 'trap-focus';
  closeSheetOnEsc: boolean;
  content: ReactNode;
}

const withSheetDefaults = (data: SheetData) => ({ ...data, modal: data.modal ?? true, closeSheetOnEsc: data.closeSheetOnEsc ?? true });

interface SheetStoreState {
  sheets: InternalSheet[];

  create: (content: ReactNode, data: SheetData) => string;
  replace: (content: ReactNode, data: SheetData) => string;
  update: (id: string, updates: Partial<InternalSheet>) => void;
  /** Closes the sheet: it plays its exit before its entry goes. */
  remove: (id: string, opts?: CloseOptions) => void;
  removeAll: (opts?: CloseOptions) => void;
  /** Removes, as a cleanup, every sheet that neither is pinned nor keeps itself on a route change to `pathname`. */
  removeOnRouteChange: (pathname: string) => void;
  /** Deletes the closed entries, of `id` alone when given. */
  drop: (id?: string) => void;
  /** An open sheet: a closing one is not found. */
  get: (id: string) => InternalSheet | undefined;
}

export const useSheeter = create<SheetStoreState>()((set, get) => ({
  sheets: [],

  create: (content, data) => {
    blurAndStashTrigger();

    set((state) => ({
      sheets: [...state.sheets.filter((sheet) => sheet.id !== data.id), { ...withSheetDefaults(data), open: true, content }],
    }));
    return data.id;
  },

  replace: (content, data) => {
    if (!get().get(data.id)) return get().create(content, data);

    // Merges into the open sheet: an option passed as undefined clears its value or takes its default.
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
