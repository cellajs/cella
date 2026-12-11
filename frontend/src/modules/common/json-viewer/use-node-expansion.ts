// review status:unreviewed

import { useEffect, useRef, useState } from 'react';
import { useJsonViewerContext } from '~/modules/common/json-viewer/context';
import type { JsonPath } from '~/modules/common/json-viewer/utils';
import { scrollBehavior } from '~/utils/reduced-motion';

const isPathPrefix = (path: JsonPath, target: JsonPath | null) =>
  !!target?.length && path.length <= target.length && path.every((segment, index) => String(segment) === String(target[index]));

const refTargetFlash: Keyframe[] = [
  { backgroundColor: 'rgb(251 191 36)', boxShadow: '0 0 0 2px rgb(251 191 36)', borderRadius: '4px' },
  { backgroundColor: 'rgb(251 191 36)', boxShadow: '0 0 0 2px rgb(251 191 36)', borderRadius: '4px', offset: 0.7, easing: 'ease-out' },
  { backgroundColor: 'transparent', boxShadow: 'none', borderRadius: '4px' },
];

/** `targetPath` is a new array per navigation: following a $ref again reopens its path and flashes its target. */
export function useNodeExpansion(path: JsonPath, initiallyExpanded: boolean) {
  const { targetPath, searchMatchPath, expandAll } = useJsonViewerContext();
  const isOnTargetPath = isPathPrefix(path, targetPath);
  const isOnSearchMatchPath = isPathPrefix(path, searchMatchPath);

  const [isExpanded, setIsExpanded] = useState(initiallyExpanded || expandAll || isOnTargetPath || isOnSearchMatchPath);
  const [triggers, setTriggers] = useState({ expandAll, targetPath, searchMatchPath });
  if (triggers.expandAll !== expandAll || triggers.targetPath !== targetPath || triggers.searchMatchPath !== searchMatchPath) {
    setTriggers({ expandAll, targetPath, searchMatchPath });
    const opens =
      (expandAll && !triggers.expandAll) ||
      (isOnTargetPath && targetPath !== triggers.targetPath) ||
      (isOnSearchMatchPath && searchMatchPath !== triggers.searchMatchPath);
    if (opens) setIsExpanded(true);
  }

  const isCurrentMatch = isOnSearchMatchPath && path.length === searchMatchPath?.length;
  const rowRef = useRef<HTMLDivElement>(null);
  // Also runs on mount: a row inside a collapsed node exists only after its ancestors expanded.
  useEffect(() => {
    if (isCurrentMatch) rowRef.current?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  }, [isCurrentMatch, searchMatchPath]);

  const isRefTarget = isOnTargetPath && path.length === targetPath?.length;
  const keyRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!isRefTarget) return;
    keyRef.current?.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
    keyRef.current?.animate(refTargetFlash, 3000);
  }, [isRefTarget, targetPath]);

  return { isExpanded, setIsExpanded, isCurrentMatch, rowRef, keyRef };
}
