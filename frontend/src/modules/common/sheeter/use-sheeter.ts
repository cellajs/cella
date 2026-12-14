// review:unreviewed

import type { ReactNode } from 'react';
import { create } from 'zustand';
import { blurAndStashTrigger, removeAndNotify, type TriggerRef, updateById, withDefaults } from '~/modules/common/overlay-store-helpers';

export type { TriggerRef } from '~/modules/common/overlay-store-helpers';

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
  closeSheetOnEsc?: boolean;
  modal?: boolean | 'trap-focus';
  disablePointerDismissal?: boolean;
  /** Keeps the page beside the sheet usable: no modal, no outside-press close, and a route change keeps it. */
  pinned?: boolean;
  /** A function decides per target pathname; by default a route change closes the sheet. */
  keepOnRouteChange?: boolean | ((pathname: string) => boolean);
  /** A new key fades the old content out and the new content in. */
  contentKey?: string;
  /** Closing hides the sheet until `unmount`: a later `create` with its id reopens it without a mount. */
  keepMounted?: boolean;
  /** `false` renders the sheet closed for a later `create` to open; an existing id then stays as it is. */
  open?: boolean;
  onClose?: (isCleanup?: boolean) => void;
}

export interface InternalSheet extends SheetData {
  content: ReactNode;
}

interface CloseOptions {
  isCleanup?: boolean;
}

/** A closed `keepMounted` sheet stays in the list with `open: false`; other sheets leave the list. */
function closeAndNotify(set: (state: { sheets: InternalSheet[] }) => void, sheets: InternalSheet[], toClose: InternalSheet[], opts?: CloseOptions) {
  // A closed keepMounted sheet has nothing left to close
  const closing = toClose.filter((sheet) => !sheet.keepMounted || sheet.open !== false);
  const remaining = sheets.flatMap((sheet) => {
    if (!closing.includes(sheet)) return [sheet];
    return sheet.keepMounted ? [{ ...sheet, open: false }] : [];
  });
  removeAndNotify(() => set({ sheets: remaining }), sheets, closing, opts);
}

interface SheetStoreState {
  sheets: InternalSheet[];

  create: (content: ReactNode, data: SheetData) => string;
  replace: (content: ReactNode, data: SheetData) => string;
  update: (id: string, updates: Partial<InternalSheet>) => void;
  remove: (id?: string, opts?: CloseOptions) => void;
  /** Removes, as a cleanup, every sheet that neither is pinned nor keeps itself on a route change to `pathname`. */
  removeOnRouteChange: (pathname: string) => void;
  /** Removes a sheet for good, a closed keepMounted sheet included. */
  unmount: (id: string) => void;
  get: (id: string) => InternalSheet | undefined;
}

export const useSheeter = create<SheetStoreState>()((set, get) => ({
  sheets: [],

  create: (content, data) => {
    // A closed sheet leaves focus where it is, and an existing sheet with its id as it is
    if (data.open === false && get().get(data.id)) return data.id;
    if (data.open !== false) blurAndStashTrigger();

    const defaults = { open: true, modal: true };

    set((state) => ({
      sheets: [...state.sheets.filter((sheet) => sheet.id !== data.id), { ...withDefaults(defaults, data), content }],
    }));
    return data.id;
  },

  replace: (content, data) => {
    if (!get().get(data.id)) return get().create(content, data);

    // Merges into the open sheet: an option passed as undefined clears its value.
    set((state) => ({ sheets: updateById(state.sheets, data.id, { ...data, content, open: true }) }));
    return data.id;
  },

  update: (id, updates) => set((state) => ({ sheets: updateById(state.sheets, id, updates) })),

  remove: (id, opts) => {
    const { sheets } = get();
    const toRemove = id === undefined ? sheets : sheets.filter((sheet) => sheet.id === id);
    closeAndNotify(set, sheets, toRemove, opts);
  },

  removeOnRouteChange: (pathname) => {
    const { sheets } = get();
    const keeps = ({ pinned, keepOnRouteChange }: InternalSheet) =>
      pinned || (typeof keepOnRouteChange === 'function' ? keepOnRouteChange(pathname) : !!keepOnRouteChange);
    closeAndNotify(
      set,
      sheets,
      sheets.filter((sheet) => !keeps(sheet)),
      { isCleanup: true },
    );
  },

  unmount: (id) => {
    const { sheets } = get();
    const sheet = get().get(id);
    if (!sheet) return;
    // A closed sheet already had its onClose
    if (sheet.open === false) set({ sheets: sheets.filter((other) => other !== sheet) });
    else removeAndNotify((remaining) => set({ sheets: remaining }), sheets, [sheet], { isCleanup: true });
  },

  get: (id) => get().sheets.find((sheet) => sheet.id === id),
}));

export { useSheeter as sheeter };
