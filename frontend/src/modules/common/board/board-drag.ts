// review:unreviewed

import { createContext, use } from 'react';

interface PanelReorder {
  registerHandle: (el: HTMLElement | null) => void;
  onMove: (step: -1 | 1) => void;
  /** Set while the browser draws the drag preview; the mounted handle portals its chip into it. */
  previewContainer: HTMLElement | null;
  index: number;
  total: number;
}

interface BoardPanelContextValue {
  panelId: string;
  onToggleCollapsed: () => void;
  /** Null when the panel is not reorderable */
  reorder: PanelReorder | null;
}

export const BoardPanelContext = createContext<BoardPanelContextValue | null>(null);

/** The board panel around it; null outside a board layout. */
export const useBoardPanel = () => use(BoardPanelContext);
