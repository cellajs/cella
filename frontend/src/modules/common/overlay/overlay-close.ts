// review:unreviewed

import { createContext, use } from 'react';

export interface OverlayClose {
  close: () => void;
  /** Returns to the overlay's previous content, or closes when there is none. */
  back: () => void;
  /** `menu` is the dropdowner's desktop menu, `drawer` a phone's drawer. */
  surface: 'menu' | 'drawer' | 'popup';
  canGoBack?: boolean;
}

export const OverlayCloseContext = createContext<OverlayClose | null>(null);

/** How content closes the overlay it is in, with no id or `close` prop; `remove(id)` is for code outside it. Null outside an overlay. */
export const useOverlayClose = () => use(OverlayCloseContext);

/** True in a phone's drawer, where actions are action-sheet rows (`Button variant="row"`). */
export const useInDrawer = () => useOverlayClose()?.surface === 'drawer';
