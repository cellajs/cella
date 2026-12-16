// review:unreviewed

import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements, monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { pointerOutsideOfPreview } from '@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview';
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview';
import { attachClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/attach-closest-edge';
import { extractClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge/extract-closest-edge';
import type { Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/types';
import { motion } from 'motion/react';
import { type ReactNode, type Ref, type RefObject, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useLatestRef } from '~/hooks/use-latest-ref';
import { BoardPanelContext } from '~/modules/common/board/board-drag';
import { boardStore, useBoardStore } from '~/modules/common/board/board-store';
import { DropIndicator } from '~/modules/common/drop-indicator';
import { followReorderFocus } from '~/modules/common/reorder-handle/reorder-handle';
import { panelGlideDuration } from '~/modules/common/resizable-panels/panel-group';
import { type PanelGroupApi, ResizablePanel, ResizablePanelGroup, ResizableSeparator } from '~/modules/common/resizable-panels/resizable-panels';
import { ScrollArea } from '~/modules/ui/scroll-area';
import { scrollBehavior } from '~/utils/reduced-motion';

/** In px */
export const panelMinWidth = 300;
/** In px */
export const collapsedPanelMinWidth = 46;

export interface BoardLayoutPanel {
  panelId: string;
  /** Accessible name */
  label?: string;
}

export interface BoardLayoutHandle {
  expandAndScrollToPanel: (panelId: string) => void;
}

interface BoardLayoutProps {
  boardId: string;
  panels: BoardLayoutPanel[];
  defaultLayout: Record<string, number>;
  onLayoutChanged?: (layout: Record<string, number>) => void;
  children: (panelId: string, index: number) => ReactNode;
  /** Makes the panels reorderable; without it a panel stays in its place. */
  onPanelReorder?: (newOrder: string[], sourcePanelId: string) => void;
  ref?: Ref<BoardLayoutHandle>;
}

// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which pragmatic-drag-and-drop's data records ask for
type PanelReorderDragData = { dragItem: true; type: 'panelReorder'; panelId: string };

const isPanelReorderDragData = (data: Record<string | symbol, unknown>): data is PanelReorderDragData =>
  data.dragItem === true && data.type === 'panelReorder' && typeof data.panelId === 'string';

/** Null when an id is missing or the order does not change. */
function reorderPanels(currentOrder: string[], sourceId: string, targetId: string, edge: Edge | null): string[] | null {
  const fromIndex = currentOrder.indexOf(sourceId);
  const toIndex = currentOrder.indexOf(targetId);
  if (fromIndex === -1 || toIndex === -1) return null;

  const newOrder = currentOrder.filter((id) => id !== sourceId);
  const newTargetIdx = newOrder.indexOf(targetId);
  const insertIdx = edge === 'right' ? newTargetIdx + 1 : newTargetIdx;
  newOrder.splice(insertIdx, 0, sourceId);

  if (newOrder.every((id, i) => currentOrder[i] === id)) return null;
  return newOrder;
}

// Panel widths are in pixels, not percentages.
export function BoardLayout({ boardId, panels, defaultLayout, onLayoutChanged, children, onPanelReorder, ref }: BoardLayoutProps) {
  const reorderable = !!onPanelReorder;
  const setPanelCollapsed = useBoardStore((state) => state.setPanelCollapsed);
  const groupRef = useRef<PanelGroupApi>(null);

  const handlePanelToggle = (panelId: string) => groupRef.current?.togglePanel(panelId);

  // A store write that unfolds a mounted panel is a command, and the group glides the panel open.
  // A fold goes through the group alone: it reports one at the glide's end, and a store write would swap the content before the edge moves.
  useEffect(
    () =>
      boardStore.subscribe((state, prev) => {
        if (state.panelCollapseState === prev.panelCollapseState) return;
        for (const [panelId, collapsed] of Object.entries(prev.panelCollapseState)) {
          if (collapsed && !state.panelCollapseState[panelId]) groupRef.current?.expandPanel(panelId);
        }
      }),
    [],
  );

  useImperativeHandle(ref, () => ({
    expandAndScrollToPanel(panelId: string) {
      groupRef.current?.expandPanel(panelId);

      // Once the glide has the panel at its open width
      window.setTimeout(() => {
        const el = document.querySelector(`[data-panel="${CSS.escape(panelId)}"]`);
        el?.scrollIntoView({ behavior: scrollBehavior(), inline: 'nearest' });
      }, panelGlideDuration);
    },
  }));

  const panelIdsRef = useLatestRef(panels.map((p) => p.panelId));

  const [dropIndicator, setDropIndicator] = useState<{ panelId: string; edge: Edge } | null>(null);

  // pdnd's onDrag fires continuously over a target; keeping the previous object skips re-renders while the edge holds
  const updateDropIndicator = (next: { panelId: string; edge: Edge } | null) => {
    setDropIndicator((prev) => (prev?.panelId === next?.panelId && prev?.edge === next?.edge ? prev : next));
  };

  useEffect(() => {
    if (!onPanelReorder) return;
    return monitorForElements({
      canMonitor: ({ source }) => isPanelReorderDragData(source.data),
      onDrop: ({ source, location }) => {
        setDropIndicator(null);
        const target = location.current.dropTargets[0];
        if (!target) return;
        if (!isPanelReorderDragData(source.data) || !isPanelReorderDragData(target.data)) return;

        const edge = extractClosestEdge(target.data);
        const currentOrder = panelIdsRef.current;
        const newOrder = reorderPanels(currentOrder, source.data.panelId, target.data.panelId, edge);
        if (!newOrder) return;

        onPanelReorder(newOrder, source.data.panelId);
      },
    });
  }, [onPanelReorder, panelIdsRef]);

  const panelGroup = (
    <ResizablePanelGroup
      key={boardId}
      ref={groupRef}
      {...{ defaultLayout, onLayoutChanged }}
      onCollapseChange={setPanelCollapsed}
      className="group/board h-[inherit]"
    >
      {panels.map(({ panelId, label }, i) => (
        <motion.div
          key={panelId}
          // Without reordering, layout animation would only slide panels while a fit snaps their widths.
          // No layoutId: with one, StrictMode's remount slides the panel from its pre-fit place.
          layout={reorderable ? 'position' : false}
          className="relative flex shrink-0"
        >
          {reorderable && dropIndicator?.panelId === panelId && dropIndicator.edge === 'left' && (
            <DropIndicator edge="left" gap={i === 0 ? 0 : 0.6} />
          )}
          {/* Panel content marks what fades with `hint-fade-out`: frames and avatars stay solid through a collapse hint. */}
          <ResizablePanel id={panelId} minWidth={panelMinWidth} collapsedWidth={collapsedPanelMinWidth} label={label}>
            <BoardPanelFrame
              {...{ panelId, panelIdsRef, onPanelReorder }}
              index={i}
              total={panels.length}
              onEdgeChange={updateDropIndicator}
              onPanelToggle={handlePanelToggle}
            >
              {children(panelId, i)}
            </BoardPanelFrame>
          </ResizablePanel>
          {reorderable && dropIndicator?.panelId === panelId && dropIndicator.edge === 'right' && <DropIndicator edge="right" gap={-0.1} />}

          {i < panels.length - 1 && (
            <ResizableSeparator
              index={i}
              className="border-background hover:bg-primary/50 focus-visible:bg-primary data-[separator=drag]:bg-primary mx-[0.02rem] w-1.5 rounded border bg-transparent transition-colors"
            />
          )}
        </motion.div>
      ))}
    </ResizablePanelGroup>
  );

  // `overscroll-x-none`: with auto, the overscroll chains to the page, which Chrome slides sideways as a whole
  return (
    <ScrollArea
      className="isolate transition sm:h-[calc(100dvh-var(--board-offset-sm,4rem))] md:h-[calc(100dvh-var(--board-offset-md,4.88rem))]"
      // The row stays as high as the frame: the columns scroll inside it
      viewportClassName="grid-rows-[100%] overflow-y-hidden! overscroll-x-none overscroll-y-auto"
      autoScrollOnDrag="horizontal"
    >
      {panelGroup}
    </ScrollArea>
  );
}

interface BoardPanelFrameProps {
  panelId: string;
  index: number;
  total: number;
  panelIdsRef: RefObject<string[]>;
  onEdgeChange: (indicator: { panelId: string; edge: Edge } | null) => void;
  onPanelToggle: (panelId: string) => void;
  onPanelReorder?: (newOrder: string[], sourcePanelId: string) => void;
  children: ReactNode;
}

function BoardPanelFrame({ panelId, index, total, panelIdsRef, onEdgeChange, onPanelToggle, onPanelReorder, children }: BoardPanelFrameProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [handleEl, setHandleEl] = useState<HTMLElement | null>(null);
  const [previewContainer, setPreviewContainer] = useState<HTMLElement | null>(null);

  const reorder = onPanelReorder
    ? {
        registerHandle: setHandleEl,
        onMove: (step: -1 | 1) => {
          const currentOrder = panelIdsRef.current;
          const currentIdx = currentOrder.indexOf(panelId);
          const targetIdx = currentIdx + step;
          if (targetIdx < 0 || targetIdx >= currentOrder.length) return;

          const newOrder = [...currentOrder];
          [newOrder[currentIdx], newOrder[targetIdx]] = [newOrder[targetIdx], newOrder[currentIdx]];
          onPanelReorder(newOrder, panelId);
        },
        previewContainer,
        index,
        total,
      }
    : null;

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || !onPanelReorder) return;

    const cleanups: (() => void)[] = [
      dropTargetForElements({
        element: wrapper,
        canDrop: ({ source }) => isPanelReorderDragData(source.data) && source.data.panelId !== panelId,
        getIsSticky: () => true,
        getData: ({ input }) =>
          attachClosestEdge({ dragItem: true, type: 'panelReorder' as const, panelId }, { element: wrapper, input, allowedEdges: ['left', 'right'] }),
        onDrag: ({ self, source }) => {
          const edge = extractClosestEdge(self.data);
          if (!edge || !isPanelReorderDragData(source.data)) return onEdgeChange(null);

          const panelIds = panelIdsRef.current;
          const targetIdx = panelIds.indexOf(panelId);
          const sourceIdx = panelIds.indexOf(source.data.panelId);
          const neighborIdx = edge === 'left' ? targetIdx - 1 : targetIdx + 1;
          if (sourceIdx === neighborIdx) return onEdgeChange(null);

          onEdgeChange({ panelId, edge });
        },
        onDragLeave: () => onEdgeChange(null),
        onDrop: () => onEdgeChange(null),
      }),
    ];

    if (handleEl) {
      cleanups.push(
        // The handle is the drag source: a draggable element turns off text selection for everything in it
        draggable({
          element: handleEl,
          getInitialData: () => ({ dragItem: true, type: 'panelReorder' as const, panelId }),
          onDrop: () => followReorderFocus(panelId),
          onGenerateDragPreview: ({ nativeSetDragImage }) =>
            setCustomNativeDragPreview({
              nativeSetDragImage,
              getOffset: pointerOutsideOfPreview({ x: '8px', y: '4px' }),
              render({ container }) {
                setPreviewContainer(container);
                return () => setPreviewContainer(null);
              },
            }),
        }),
      );
    }

    return combine(...cleanups);
  }, [panelId, panelIdsRef, handleEl, onEdgeChange, onPanelReorder]);

  return (
    <BoardPanelContext value={{ panelId, onToggleCollapsed: () => onPanelToggle(panelId), reorder }}>
      <div ref={wrapperRef} className="h-full">
        {children}
      </div>
    </BoardPanelContext>
  );
}
