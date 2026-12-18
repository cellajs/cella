// review:unreviewed

export interface TreeItem {
  id: string;
  parentId: string | null;
  displayOrder: number;
}

export type TreeRow<T> = T & {
  _depth: number;
  _hasChildren: boolean;
  /** Direct children, also while collapsed. */
  _childCount: number;
  _isExpanded: boolean;
  /** Also true for the last root row. */
  _isLastChild: boolean;
  /** Always false at depth 0. */
  _parentIsLastChild: boolean;
  /** Levels below this row (leaf = 0), collapsed descendants included. */
  _subtreeHeight: number;
  /** This row and the row above both have children, joined by one line: a parent and its first child, or two siblings. */
  _joinsToggleAbove: boolean;
  /** Mirror of `_joinsToggleAbove` for the row below. */
  _joinsToggleBelow: boolean;
};

/** Builds the visible depth-first rows; a parent is expanded unless `collapsedIds` holds it. */
export function buildTree<T extends TreeItem>(items: T[], collapsedIds: ReadonlySet<string>): TreeRow<T>[] {
  const childrenMap = new Map<string | null, T[]>();
  for (const item of items) {
    const siblings = childrenMap.get(item.parentId);
    if (siblings) siblings.push(item);
    else childrenMap.set(item.parentId, [item]);
  }

  for (const siblings of childrenMap.values()) siblings.sort((a, b) => a.displayOrder - b.displayOrder);

  const subtreeHeightCache = new Map<string, number>();
  function computeSubtreeHeight(itemId: string): number {
    const cached = subtreeHeightCache.get(itemId);
    if (cached !== undefined) return cached;
    const children = childrenMap.get(itemId);
    if (!children || children.length === 0) {
      subtreeHeightCache.set(itemId, 0);
      return 0;
    }
    let max = 0;
    for (const child of children) {
      const childHeight = computeSubtreeHeight(child.id);
      if (childHeight > max) max = childHeight;
    }
    const height = max + 1;
    subtreeHeightCache.set(itemId, height);
    return height;
  }

  const result: TreeRow<T>[] = [];

  function walk(parentId: string | null, depth: number, parentIsLastChild: boolean) {
    const children = childrenMap.get(parentId);
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const item = children[i];
      const { id } = item;
      const directChildren = childrenMap.get(id);
      const hasChildren = directChildren !== undefined;
      const isExpanded = hasChildren && !collapsedIds.has(id);
      const isLastChild = i === children.length - 1;
      // A row with children above is this row's parent or collapsed previous sibling, unless it sits deeper.
      const above = result.at(-1);
      const joinsToggleAbove = hasChildren && depth > 0 && above?._hasChildren === true && depth >= above._depth;
      if (joinsToggleAbove) above._joinsToggleBelow = true;
      result.push({
        ...item,
        _depth: depth,
        _hasChildren: hasChildren,
        _childCount: directChildren?.length ?? 0,
        _isExpanded: isExpanded,
        _isLastChild: isLastChild,
        _parentIsLastChild: parentIsLastChild,
        _subtreeHeight: computeSubtreeHeight(id),
        _joinsToggleAbove: joinsToggleAbove,
        _joinsToggleBelow: false,
      });
      if (isExpanded) walk(id, depth + 1, isLastChild);
    }
  }

  walk(null, 0, false);
  return result;
}
