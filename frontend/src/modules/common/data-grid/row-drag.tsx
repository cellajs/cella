// review:unreviewed

import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview';
import { createContext, type Key, type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import { CellComponent, defaultRenderCell } from '~/modules/common/data-grid/cell';
import type { CellRendererProps, RenderRowProps } from '~/modules/common/data-grid/types';
import { cn } from '~/utils/cn';

const rowDragType = 'dg-row';
// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which pragmatic-drag-and-drop's data records ask for
type RowDragData = { type: typeof rowDragType; rowIdx: number };

const isRowDragData = (data: Record<string, unknown>): data is RowDragData => data.type === rowDragType;

interface RowDragConfig<TRow> {
  onRowReorder: (fromIdx: number, toIdx: number, edge: 'top' | 'bottom') => void;
  onRowReparent?: (fromIdx: number, toIdx: number) => void;
  /** Runs per zone on every drag move: keep it O(1) or O(depth). */
  canDropRow?: (args: { fromIdx: number; toIdx: number; zone: 'top' | 'bottom' | 'center' }) => boolean;
  renderRowDragPreview?: (row: TRow) => ReactNode;
}

interface RowDragArgs<TRow> extends Partial<RowDragConfig<TRow>> {
  renderRow: (key: Key, props: RenderRowProps<TRow>) => ReactNode;
  enableVirtualization: boolean;
}

/** Turns on row drag while `onRowReorder` is set: each row becomes a drop target and each `rowDragHandle` cell a drag source. */
export function useRowDrag<TRow>({
  onRowReorder,
  onRowReparent,
  canDropRow,
  renderRowDragPreview,
  renderRow,
  enableVirtualization,
}: RowDragArgs<TRow>) {
  // Stable callbacks keep the drag config, and with it every row and cell, unchanged when a caller passes new callbacks.
  const onRowReorderLatest = useLatestCallback(onRowReorder);
  const onRowReparentLatest = useLatestCallback(onRowReparent);
  const canDropRowLatest = useLatestCallback(canDropRow);
  const renderRowDragPreviewLatest = useLatestCallback(renderRowDragPreview);

  if (!onRowReorderLatest) return { renderRow, renderCell: defaultRenderCell, animateReorder: false };

  const config: RowDragConfig<TRow> = {
    onRowReorder: onRowReorderLatest,
    onRowReparent: onRowReparentLatest,
    canDropRow: canDropRowLatest,
    renderRowDragPreview: renderRowDragPreviewLatest,
  };

  return {
    renderRow: (key: Key, props: RenderRowProps<TRow>) => (
      <RowDropTarget<TRow> key={key} rowKey={key} {...props} config={config} renderRow={renderRow} />
    ),
    renderCell: (key: Key, props: CellRendererProps<TRow>) =>
      props.column.rowDragHandle === true ? <RowDragCell<TRow> key={key} {...props} config={config} /> : defaultRenderCell(key, props),
    // Motion-animated reorder needs every row mounted: virtualized rows unmount mid-scroll and break FLIP.
    animateReorder: !enableVirtualization,
  };
}

interface RowDropTargetProps<TRow> extends RenderRowProps<TRow> {
  rowKey: Key;
  config: RowDragConfig<TRow>;
  renderRow: (key: Key, props: RenderRowProps<TRow>) => ReactNode;
}

type DropZone = 'top' | 'bottom' | 'center';

/** Drop indicators update a data attribute on the row, not React state. */
function RowDropTarget<TRow>({ rowKey, config, renderRow, ...props }: RowDropTargetProps<TRow>) {
  // Callback ref: the React Compiler skips a component that passes a ref object to a function during render
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  // Last row element marked with `data-drop-edge`, cleared when the pointer reaches another row.
  const prevRowElRef = useRef<HTMLElement | null>(null);
  const { rowIdx } = props;
  const allowCenter = config.onRowReparent != null;
  const canDropRow = config.canDropRow;

  useEffect(() => {
    if (!el) return;

    // Cached to skip layout reads on pointer move; refreshed on scroll because auto-scroll moves the row.
    let cached: { top: number; height: number } | null = null;
    const refreshRect = () => {
      const r = el.getBoundingClientRect();
      cached = { top: r.top, height: r.height };
      return cached;
    };
    const onScroll = () => {
      if (cached) refreshRect();
    };

    const buildIsZoneAllowed = (fromIdx: number) => (zone: DropZone) => {
      if (zone === 'center' && !allowCenter) return false;
      if (canDropRow && !canDropRow({ fromIdx, toIdx: rowIdx, zone })) return false;
      return true;
    };

    const unregister = dropTargetForElements({
      element: el,
      canDrop: ({ source }) => {
        if (!isRowDragData(source.data) || source.data.rowIdx === rowIdx) return false;
        const isAllowed = buildIsZoneAllowed(source.data.rowIdx);
        return isAllowed('top') || isAllowed('bottom') || isAllowed('center');
      },
      getData: ({ input, source }): RowDragData & { dropZone: DropZone | null } => {
        const rect = cached ?? refreshRect();
        const fromIdx = isRowDragData(source.data) ? source.data.rowIdx : -1;
        const zone = resolveDropZone(rect.top, rect.height, input.clientY, buildIsZoneAllowed(fromIdx));
        return { type: rowDragType, rowIdx, dropZone: zone };
      },
      onDragEnter: () => {
        refreshRect();
        // Passive capture-phase scroll catches any scrolling ancestor without per-element listeners.
        window.addEventListener('scroll', onScroll, { capture: true, passive: true });
      },
      onDrag: ({ self, source }) => {
        if (!isRowDragData(source.data)) return;
        const zone = self.data.dropZone as DropZone | null;
        // Redirect bottom to the next row's top only when that row accepts this drag's `top` zone.
        const allowRedirect = zone !== 'bottom' || !canDropRow || canDropRow({ fromIdx: source.data.rowIdx, toIdx: rowIdx + 1, zone: 'top' });
        setRowDropEdge(el, zone, prevRowElRef, allowRedirect);
      },
      onDragLeave: () => {
        window.removeEventListener('scroll', onScroll, { capture: true });
        cached = null;
        setRowDropEdge(el, null, prevRowElRef);
      },
      onDrop: ({ self, source }) => {
        window.removeEventListener('scroll', onScroll, { capture: true });
        cached = null;
        setRowDropEdge(el, null, prevRowElRef);
        if (!isRowDragData(source.data)) return;
        const zone = self.data.dropZone as DropZone | null;
        if (zone === null) return;
        // Final guard: check again at drop time in case state moved.
        if (canDropRow && !canDropRow({ fromIdx: source.data.rowIdx, toIdx: rowIdx, zone })) return;
        if (zone === 'center') config.onRowReparent?.(source.data.rowIdx, rowIdx);
        else config.onRowReorder(source.data.rowIdx, rowIdx, zone);
      },
    });
    // A row that unmounts or re-registers mid-drag gets no onDragLeave, which would leave its scroll listener behind
    return () => {
      unregister();
      window.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, [el, rowIdx, allowCenter, canDropRow, config]);

  return renderRow(rowKey, { ...props, ref: setEl });
}

function resolveDropZone(rectTop: number, rectHeight: number, clientY: number, isZoneAllowed: (zone: DropZone) => boolean): DropZone | null {
  const ratio = (clientY - rectTop) / rectHeight;
  // The zone under the cursor first, then the closer of the other two.
  let preference: DropZone[];
  if (ratio < 0.25) preference = ['top', 'center', 'bottom'];
  else if (ratio > 0.75) preference = ['bottom', 'center', 'top'];
  else if (ratio < 0.5) preference = ['center', 'top', 'bottom'];
  else preference = ['center', 'bottom', 'top'];
  for (const zone of preference) if (isZoneAllowed(zone)) return zone;
  return null;
}

/** A bottom edge may paint on the next row's top; the drop keeps the original zone. */
function setRowDropEdge(rowEl: HTMLElement, zone: DropZone | null, prevRowElRef: { current: HTMLElement | null }, allowRedirect = true) {
  let target: { el: HTMLElement; edge: DropZone } | null = null;
  if (zone !== null) {
    const next = zone === 'bottom' ? rowEl.nextElementSibling : null;
    // Redirect only to a next grid row that accepts the drop, never to a measurement node.
    if (allowRedirect && next instanceof HTMLElement && next.classList.contains('dg-row')) target = { el: next, edge: 'top' };
    else target = { el: rowEl, edge: zone };
  }

  const prev = prevRowElRef.current;
  if (prev && prev !== target?.el) prev.removeAttribute('data-drop-edge');
  if (!target) {
    prevRowElRef.current = null;
    return;
  }
  const { el, edge } = target;
  if (el.getAttribute('data-drop-edge') !== edge) el.setAttribute('data-drop-edge', edge);
  prevRowElRef.current = el;
}

/** A control inside a handle cell registers here to become the row's only drag source. */
export const RowDragHandleContext = createContext<((handle: HTMLElement | null) => void) | null>(null);

function RowDragCell<TRow>({ rowIdx, row, column, className, config, ...props }: CellRendererProps<TRow> & { config: RowDragConfig<TRow> }) {
  const ref = useRef<HTMLDivElement>(null);
  // `isDragging` flips twice per drag: this state never updates per mousemove.
  const [isDragging, setIsDragging] = useState(false);
  const [preview, setPreview] = useState<{ container: HTMLElement } | null>(null);
  const [handle, setHandle] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    return draggable({
      element: handle ?? el,
      getInitialData: (): RowDragData => ({ type: rowDragType, rowIdx }),
      onGenerateDragPreview: ({ nativeSetDragImage }) =>
        setCustomNativeDragPreview({
          nativeSetDragImage,
          getOffset: () => ({ x: 16, y: 16 }),
          render: ({ container }) => setPreview({ container }),
        }),
      onDragStart: () => setIsDragging(true),
      onDrop: () => {
        setIsDragging(false);
        setPreview(null);
      },
    });
  }, [rowIdx, handle]);

  const dragPreview =
    preview &&
    createPortal(
      config.renderRowDragPreview ? (
        config.renderRowDragPreview(row)
      ) : (
        <div className="bg-background rounded border px-2 py-1 text-sm shadow-md">Row {rowIdx + 1}</div>
      ),
      preview.container,
    );

  return (
    <RowDragHandleContext value={setHandle}>
      <CellComponent ref={ref} rowIdx={rowIdx} row={row} column={column} className={cn(className, { 'opacity-40': isDragging })} {...props} />
      {dragPreview}
    </RowDragHandleContext>
  );
}
