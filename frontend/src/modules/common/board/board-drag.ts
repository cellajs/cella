// review status:unreviewed

import { createContext, useContext } from 'react';

interface PanelDragContext {
  panelId: string;
  registerHandle: (el: HTMLElement | null) => void;
  onMove: (step: -1 | 1) => void;
  onToggleCollapsed: () => void;
  /** Set while the browser draws the drag preview; the mounted handle portals its chip into it. */
  previewContainer: HTMLElement | null;
  index: number;
  total: number;
}

export const PanelDragHandleContext = createContext<PanelDragContext | null>(null);

interface PanelCollapseContextValue {
  panelId: string;
  onToggleCollapsed: () => void;
}

export const PanelCollapseContext = createContext<PanelCollapseContextValue | null>(null);

/** Collapse for the panel around it, reorderable or not; null outside a board layout. */
export const usePanelCollapse = () => useContext(PanelCollapseContext);

/** @public Null when the panel is not reorderable. */
export const usePanelDragHandle = () => useContext(PanelDragHandleContext);
