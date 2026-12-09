import { useState } from 'react';
import { getEdgeOrder, getRelativeOrder } from 'shared/utils/display-order';
import { useLatestRef } from '~/hooks/use-latest-ref';
import type { TreeRowAttributes } from '~/modules/common/data-grid/types';
import { buildTree, type TreeItem, type TreeRow } from '~/modules/common/data-table/tree/build-tree';
import type { TreeContextValue } from '~/modules/common/data-table/tree/tree-context';
import type { ReorderPosition } from '~/modules/common/reorder-handle/reorder-handle';

interface UseTreeRowsOptions {
  /** In px */
  rowHeight: number;
  /** Maximum allowed nesting depth, inclusive. */
  maxDepth?: number;
  mutate: (id: string, ops: { displayOrder?: number; parentId?: string | null }) => void;
}

interface CanDropArgs {
  fromIdx: number;
  toIdx: number;
  zone: 'top' | 'bottom' | 'center';
}

function isSelfOrDescendantOf(rootId: string, candidateId: string, byId: Map<string, TreeItem>): boolean {
  if (candidateId === rootId) return true;
  let current = byId.get(candidateId);
  while (current) {
    const { parentId } = current;
    if (parentId === rootId) return true;
    if (parentId == null) return false;
    current = byId.get(parentId);
  }
  return false;
}

// Keyed by the rows array, which each render rebuilds: places are computed once per array.
const siblingPlaces = new WeakMap<readonly TreeItem[], Map<string, ReorderPosition>>();

/** The place of the row at `rowIdx` among its visible siblings. */
export function siblingPosition(rows: readonly TreeItem[], rowIdx: number): ReorderPosition {
  let places = siblingPlaces.get(rows);
  if (!places) {
    places = new Map();
    const byParent = Map.groupBy(rows, (row) => row.parentId);
    for (const siblings of byParent.values()) {
      for (const [index, row] of siblings.entries()) places.set(row.id, { index, total: siblings.length });
    }
    siblingPlaces.set(rows, places);
  }
  return places.get(rows[rowIdx]?.id) ?? { index: 0, total: 1 };
}

/** ARIA treegrid attributes of the row at `rowIdx`, for the table's `treeRow`. */
function treeRowAttributes(rows: readonly TreeRow<TreeItem>[], rowIdx: number): TreeRowAttributes {
  const row = rows[rowIdx];
  const { index, total } = siblingPosition(rows, rowIdx);
  return {
    'aria-level': (row?._depth ?? 0) + 1,
    'aria-expanded': row?._hasChildren ? row._isExpanded : undefined,
    'aria-posinset': index + 1,
    'aria-setsize': total,
  };
}

const sortedChildren = <T extends TreeItem>(items: readonly T[], parentId: string | null) =>
  items.filter((item) => item.parentId === parentId).toSorted((a, b) => a.displayOrder - b.displayOrder);

/** Pair with `TreeProvider` and `ExpandToggleColumn`, and spread `gridProps` on the table; every parent starts expanded. */
export function useTreeRows<T extends TreeItem>(options: UseTreeRowsOptions) {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  // The handlers below stay stable and read the current options through this ref; render reads `options` itself
  const optionsRef = useLatestRef(options);

  const onToggle = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const buildRows = (items: T[]): TreeRow<T>[] => buildTree(items, collapsedIds);

  const canDrop = (rows: readonly TreeRow<T>[] | undefined, { fromIdx, toIdx, zone }: CanDropArgs): boolean => {
    if (!rows) return false;
    const dragged = rows[fromIdx];
    const target = rows[toIdx];
    if (!dragged || !target) return false;
    const { maxDepth } = optionsRef.current;

    // Prevents a cycle.
    const byId = new Map(rows.map((row) => [row.id, row] as const));
    if (isSelfOrDescendantOf(dragged.id, target.id, byId)) return false;

    const becomesChild = zone === 'center' || (zone === 'bottom' && target._hasChildren && target._isExpanded);
    const targetDepth = becomesChild ? target._depth + 1 : target._depth;
    if (maxDepth !== undefined && targetDepth + dragged._subtreeHeight > maxDepth - 1) return false;
    return true;
  };

  const onReorder = (rows: readonly TreeRow<T>[] | undefined, fromIdx: number, toIdx: number, edge: 'top' | 'bottom') => {
    if (!rows) return;
    const dragged = rows[fromIdx];
    const target = rows[toIdx];
    if (!dragged || !target) return;
    if (!canDrop(rows, { fromIdx, toIdx, zone: edge })) return;

    const dropAsFirstChild = edge === 'bottom' && target._hasChildren && target._isExpanded;
    const targetParentId = dropAsFirstChild ? target.id : target.parentId;
    const siblings = rows.filter((row) => row.parentId === targetParentId);
    const anchorOrder = dropAsFirstChild ? Math.min(...siblings.map((sibling) => sibling.displayOrder)) : target.displayOrder;
    const anchorEdge = dropAsFirstChild ? 'top' : edge;
    const newOrder = getRelativeOrder(siblings, anchorOrder, dragged.id, anchorEdge);

    const parentChanged = dragged.parentId !== targetParentId;
    const orderChanged = newOrder !== dragged.displayOrder;
    if (!parentChanged && !orderChanged) return;
    const ops: { displayOrder?: number; parentId?: string | null } = {};
    if (orderChanged) ops.displayOrder = newOrder;
    if (parentChanged) ops.parentId = targetParentId;
    optionsRef.current.mutate(dragged.id, ops);
  };

  // Expands a new parent: the row that moved into it stays visible.
  const expand = (id: string) => {
    setCollapsedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const onReparent = (rows: readonly TreeRow<T>[] | undefined, fromIdx: number, toIdx: number) => {
    if (!rows) return;
    const dragged = rows[fromIdx];
    const target = rows[toIdx];
    if (!dragged || !target) return;
    if (dragged.parentId === target.id) return;
    if (!canDrop(rows, { fromIdx, toIdx, zone: 'center' })) return;

    optionsRef.current.mutate(dragged.id, { parentId: target.id });
    expand(target.id);
  };

  /** Moves the row and its subtree one place among its visible siblings. */
  const onStep = (rows: readonly TreeRow<T>[], rowIdx: number, step: -1 | 1) => {
    const row = rows[rowIdx];
    if (!row) return;
    const siblings = rows.filter((sibling) => sibling.parentId === row.parentId);
    const target = siblings[siblings.indexOf(row) + step];
    if (!target) return;
    const displayOrder = getRelativeOrder(siblings, target.displayOrder, row.id, step < 0 ? 'top' : 'bottom');
    if (displayOrder !== row.displayOrder) optionsRef.current.mutate(row.id, { displayOrder });
  };

  /**
   * Outdents (-1) or indents (1) the row; `items` also holds the rows a collapsed parent hides from `rows`.
   * @returns The row's new place among its siblings, or null when it cannot move.
   */
  const onShift = (items: readonly T[], rows: readonly TreeRow<T>[], rowIdx: number, direction: -1 | 1): ReorderPosition | null => {
    const row = rows[rowIdx];
    if (!row) return null;
    const { mutate, maxDepth } = optionsRef.current;

    if (direction === 1) {
      const siblings = sortedChildren(items, row.parentId);
      const parent = siblings[siblings.findIndex((sibling) => sibling.id === row.id) - 1];
      if (!parent) return null;
      if (maxDepth !== undefined && row._depth + 1 + row._subtreeHeight > maxDepth - 1) return null;
      const children = sortedChildren(items, parent.id);
      mutate(row.id, {
        parentId: parent.id,
        displayOrder: getEdgeOrder(
          children.map((child) => child.displayOrder),
          'bottom',
        ),
      });
      expand(parent.id);
      return { index: children.length, total: children.length + 1 };
    }

    const parent = items.find((item) => item.id === row.parentId);
    if (!parent) return null;
    const parentSiblings = sortedChildren(items, parent.parentId);
    mutate(row.id, { parentId: parent.parentId, displayOrder: getRelativeOrder(parentSiblings, parent.displayOrder, row.id, 'bottom') });
    return { index: parentSiblings.indexOf(parent) + 1, total: parentSiblings.length + 1 };
  };

  const context: TreeContextValue = { onToggle, rowHeight: options.rowHeight, maxDepth: options.maxDepth };

  /** The table props of `rows`: their tree attributes and height, and with `movable` the drag and drop handlers. */
  const gridProps = (rows: readonly TreeRow<T>[], { movable }: { movable: boolean }) => ({
    treeRow: (rowIdx: number) => treeRowAttributes(rows, rowIdx),
    rowHeight: options.rowHeight,
    ...(movable && {
      onRowReorder: (fromIdx: number, toIdx: number, edge: 'top' | 'bottom') => onReorder(rows, fromIdx, toIdx, edge),
      onRowReparent: (fromIdx: number, toIdx: number) => onReparent(rows, fromIdx, toIdx),
      canDropRow: (args: CanDropArgs) => canDrop(rows, args),
    }),
  });

  return {
    /** Bind to your query's `select` option. Stable across renders. */
    buildRows,
    /** Stable across renders. */
    onToggle,
    onStep,
    onShift,
    context,
    gridProps,
  };
}
