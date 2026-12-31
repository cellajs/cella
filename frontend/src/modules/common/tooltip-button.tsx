// review:unreviewed

import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode, use } from 'react';
import { GridTooltipContext } from '~/modules/common/data-table/grid-tooltip';
import { Tooltip, TooltipContent, TooltipTrigger } from '~/modules/ui/tooltip';

interface TooltipButtonProps {
  children: ReactElement<{ 'aria-label'?: string; 'data-tooltip'?: string; 'data-tooltip-content'?: string; children?: ReactNode }>;
  toolTipContent: string;
  disabled?: boolean;
  side?: 'top' | 'bottom' | 'left' | 'right';
  sideOffset?: number;
  hideWhenDetached?: boolean;
  className?: string;
}

const hasText = (node: ReactNode): boolean =>
  Children.toArray(node).some(
    (child) =>
      typeof child === 'string' || typeof child === 'number' || (isValidElement<{ children?: ReactNode }>(child) && hasText(child.props.children)),
  );

/** In a table the tooltip is the table's own: one for all cells, below their text. */
export function TooltipButton({
  children,
  toolTipContent,
  disabled,
  side = 'bottom',
  sideOffset = 8,
  className,
  hideWhenDetached,
}: TooltipButtonProps) {
  const inTable = use(GridTooltipContext);
  // An icon-only trigger without an `aria-label` takes its accessible name from the tooltip
  const { 'aria-label': ownLabel, children: triggerContent } = children.props;
  const labelled = ownLabel !== undefined || hasText(triggerContent) ? children : cloneElement(children, { 'aria-label': toolTipContent });

  const trigger = disabled ? (
    labelled
  ) : inTable ? (
    cloneElement(labelled, { 'data-tooltip': 'true', 'data-tooltip-content': toolTipContent })
  ) : (
    <Tooltip>
      <TooltipTrigger render={labelled} />
      <TooltipContent side={side} sideOffset={sideOffset} hideWhenDetached={hideWhenDetached}>
        {toolTipContent}
      </TooltipContent>
    </Tooltip>
  );

  if (className) return <span className={className}>{trigger}</span>;
  return trigger;
}
