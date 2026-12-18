// review:unreviewed

import { ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface ExpandToggleProps {
  isExpanded: boolean;
  hasChildren: boolean;
  /** In px */
  rowHeight: number;
  /** 0 is root */
  depth?: number;
  isLastChild?: boolean;
  parentIsLastChild?: boolean;
  joinsToggleAbove: boolean;
  joinsToggleBelow: boolean;
  /** Number of levels; rows on the last level draw thin and hollow */
  maxDepth?: number;
  tabIndex?: number;
  label?: string;
  onToggle: () => void;
}

// Connector geometry in viewBox units, which equal cell pixels on desktop.

/** Column width in px. Must match the column factory's `width`. */
const col = 36;
const cx = col / 2;
const trackOffset = 4;
const solidX = cx - trackOffset;
const thinX = cx + trackOffset;
const strokeSolid = 2;
const strokeThin = 1;
/** Half the `size-5` chevron's height; elbows stop this far from the row center to clear the chevron. */
const chevronHalf = 10;

/** Draw a vertical-tangent elbow from the previous row's track to the chevron's unclipped top edge. */
function elbowAbovePath(xStart: number, xEnd: number, rowHeight: number): string {
  const yEnd = rowHeight / 2 - chevronHalf;
  const yStem = yEnd / 2;
  const midY = (yStem + yEnd) / 2;
  return `M ${xStart} 0 V ${yStem} C ${xStart} ${midY}, ${xEnd} ${midY}, ${xEnd} ${yEnd}`;
}

/** Mirror of `elbowAbovePath` for the bottom half. */
function elbowBelowPath(xStart: number, xEnd: number, rowHeight: number): string {
  const yStart = rowHeight / 2 + chevronHalf;
  const yStem = (yStart + rowHeight) / 2;
  const midY = (yStem + yStart) / 2;
  return `M ${xStart} ${yStart} C ${xStart} ${midY}, ${xEnd} ${midY}, ${xEnd} ${yStem} V ${rowHeight}`;
}

/** Root rows show only a chevron; deeper rows add solid or thin connector tracks and leaf bullets. */
export function ExpandToggle({
  isExpanded,
  hasChildren,
  rowHeight,
  depth = 0,
  isLastChild,
  parentIsLastChild,
  joinsToggleAbove,
  joinsToggleBelow,
  maxDepth,
  tabIndex,
  label,
  onToggle,
}: ExpandToggleProps) {
  const { t } = useTranslation();

  const isDeepest = maxDepth !== undefined && depth >= maxDepth - 1;
  const childIsDeepest = maxDepth !== undefined && depth + 1 >= maxDepth - 1;
  const yMid = rowHeight / 2;
  const paths: { d: string; thin: boolean }[] = [];

  // Keeps the depth-1 trunk continuous through a deepest row while its parent has siblings below.
  if (isDeepest && !parentIsLastChild) paths.push({ d: `M ${solidX} 0 V ${rowHeight}`, thin: false });

  // Between two toggles the elbow starts and ends on the center, which draws it straight.
  if (depth > 0) {
    const x = isDeepest ? thinX : solidX;
    const d = hasChildren ? elbowAbovePath(joinsToggleAbove ? cx : x, cx, rowHeight) : `M ${x} 0 V ${yMid}`;
    paths.push({ d, thin: isDeepest });
  }

  // A line below joins the first child of an expanded parent, or the next sibling of a nested row.
  if ((hasChildren && isExpanded) || (depth > 0 && !isLastChild)) {
    // The line below is as thin as the row it joins: the first child when expanded, else the next sibling.
    const thin = hasChildren && isExpanded ? childIsDeepest : isDeepest;
    const x = thin ? thinX : solidX;
    const d = hasChildren ? elbowBelowPath(cx, joinsToggleBelow ? cx : x, rowHeight) : `M ${x} ${yMid} V ${rowHeight}`;
    paths.push({ d, thin });
  }

  // Keeps the centered trunk continuous to the next sibling when children sit on the thin track.
  if (hasChildren && isExpanded && !isLastChild && childIsDeepest) paths.push({ d: elbowBelowPath(cx, solidX, rowHeight), thin: false });

  return (
    <span className="relative flex size-full items-center justify-center">
      {paths.length > 0 && (
        // Stretches to the cell for mobile rows and rem scaling; the viewBox keeps desktop coordinates.
        <svg
          aria-hidden
          className="text-input pointer-events-none absolute inset-0 size-full"
          viewBox={`0 0 ${col} ${rowHeight}`}
          preserveAspectRatio="none"
        >
          {paths.map((p, i) => (
            <path
              // biome-ignore lint/suspicious/noArrayIndexKey: paths array is rebuilt for each row; index is stable per render.
              key={i}
              d={p.d}
              stroke="currentColor"
              strokeWidth={p.thin ? strokeThin : strokeSolid}
              fill="none"
            />
          ))}
        </svg>
      )}
      {hasChildren ? (
        <Button
          variant="secondary"
          size="xs"
          data-slot="expand-toggle"
          tabIndex={tabIndex}
          aria-expanded={isExpanded}
          aria-label={label ?? (isExpanded ? t('c:collapse') : t('c:expand'))}
          draggable={false}
          className="relative size-5 rounded p-0"
          // Prevent the cell's mousedown from also toggling row selection.
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              onToggle();
            }
          }}
        >
          <ChevronRightIcon className={cn('opacity-70 transition-transform', isExpanded && 'rotate-90')} />
        </Button>
      ) : depth > 0 ? (
        // Bullet offsets of 4px match `trackOffset`: thin track for the deepest leaves, solid for inner leaves.
        isDeepest ? (
          <span
            aria-hidden
            className="border-input bg-background absolute top-1/2 left-[calc(50%+4px)] size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2"
          />
        ) : (
          <span aria-hidden className="bg-input absolute top-1/2 left-[calc(50%-4px)] size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full" />
        )
      ) : null}
    </span>
  );
}
