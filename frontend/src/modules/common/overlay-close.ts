import { createContext, useContext } from 'react';

interface OverlayClose {
  close: () => void;
  /** Returns to the overlay's previous content, or closes when there is none. */
  back: () => void;
  /** True when the overlay is a phone's bottom drawer. */
  drawer?: boolean;
}

export const OverlayCloseContext = createContext<OverlayClose | null>(null);

/** Null outside a dropdown or dialog. */
export const useOverlayClose = () => useContext(OverlayCloseContext);
