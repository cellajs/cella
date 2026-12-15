// review:unreviewed

import { createContext, use } from 'react';

export interface OverlayClose {
  close: () => void;
  /** Returns to the overlay's previous content, or closes when there is none. */
  back: () => void;
  /** `menu` is the dropdowner's desktop menu, `drawer` a phone's drawer. */
  surface: 'menu' | 'drawer' | 'popup';
  /** Set by the dropdowner: `back` returns to content that `push` replaced. */
  canGoBack?: boolean;
}

export const OverlayCloseContext = createContext<OverlayClose | null>(null);

/** Null outside a dropdown, dialog or sheet. */
export const useOverlayClose = () => use(OverlayCloseContext);

/** True in a phone's drawer, where actions are action-sheet rows (`Button variant="row"`). */
export const useInDrawer = () => useOverlayClose()?.surface === 'drawer';
