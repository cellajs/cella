// review:unreviewed

import type { KeyboardEventHandler, PointerEventHandler, ReactNode, Ref } from 'react';
import { createContext, use, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLatestCallback } from '~/hooks/use-latest-ref';
import { createPanelGroup, type PanelGroup, type PanelGroupProps } from '~/modules/common/resizable-panels/panel-group';
import { ResizeHint } from '~/modules/common/resizable-panels/resize-hint';
import { cn } from '~/utils/cn';

// Rules & visual examples → resizable-panels.md

const PanelGroupContext = createContext<PanelGroup | null>(null);

export interface PanelGroupApi {
  /** No-op when the panel is already expanded */
  expandPanel: (panelId: string) => void;
  togglePanel: (panelId: string) => void;
}

interface ResizablePanelGroupProps extends PanelGroupProps {
  ref?: Ref<PanelGroupApi>;
  className?: string;
  children: ReactNode;
}

/** A `key` change remounts the group, which re-registers every panel against `defaultLayout` (L5). */
export function ResizablePanelGroup({ ref, className, children, ...props }: ResizablePanelGroupProps) {
  const getProps = useLatestCallback(() => props);
  const [group] = useState(() => createPanelGroup(getProps));

  useImperativeHandle(ref, () => group, [group]);

  // A reorder re-renders the group but registers nothing
  useEffect(() => group.updateSeparatorAria());

  // `ref={group.observe}` would make the compiler reject `group` as a ref read during render
  const { observe } = group;

  return (
    <PanelGroupContext value={group}>
      <div ref={observe} className={cn('relative flex', className)}>
        {children}
      </div>
    </PanelGroupContext>
  );
}

interface ResizablePanelProps {
  id: string;
  /** In pixels */
  minWidth: number;
  /** In pixels, below `minWidth` */
  collapsedWidth: number;
  /** Labeled, the panel is a region landmark; unlabeled it stays generic */
  label?: string;
  children?: ReactNode;
}

/** Its content marks what a resize hint fades with `hint-fade-out` and `hint-fade-in`. */
export function ResizablePanel({ id, minWidth, collapsedWidth, label, children }: ResizablePanelProps) {
  const group = use(PanelGroupContext);
  const panelRef = useRef<HTMLElement>(null);
  const domId = useId();

  useLayoutEffect(() => {
    const element = panelRef.current;
    if (!element || !group) return;
    group.registerPanel({ id, element, minWidth, collapsedWidth });
    return () => group.unregisterPanel(id);
  }, [id, minWidth, collapsedWidth, group]);

  return (
    <section
      ref={panelRef}
      id={domId}
      data-panel={id}
      aria-label={label}
      // clip, not hidden: hidden makes this a scroll container and captures the panel's sticky elements
      className="relative shrink-0 overflow-clip in-data-gliding:transition-[width] in-data-gliding:duration-200 in-data-gliding:ease-in-out"
    >
      <div className="h-full min-w-(--open-width)">{children}</div>
      <ResizeHint />
    </section>
  );
}

const keyboardStep = 20;

const separatorKeys: Record<string, (group: PanelGroup, index: number) => void> = {
  ArrowLeft: (group, index) => group.applyKeyboardStep(index, -keyboardStep),
  ArrowRight: (group, index) => group.applyKeyboardStep(index, keyboardStep),
  Home: (group, index) => group.applyKeyboardStep(index, -keyboardStep, true),
  End: (group, index) => group.applyKeyboardStep(index, keyboardStep, true),
  Enter: (group, index) => group.toggleCollapseAtSeparator(index),
};

interface ResizableSeparatorProps {
  /** 0-based among the separators: separator i sits between panels i and i + 1 */
  index: number;
  className?: string;
}

export function ResizableSeparator({ index, className }: ResizableSeparatorProps) {
  const { t } = useTranslation();
  const group = use(PanelGroupContext);
  const separatorRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = separatorRef.current;
    if (!element || !group) return;
    group.registerSeparator(index, element);
    return () => group.unregisterSeparator(index);
  }, [index, group]);

  // The pointer capture sends the drag's later events to this separator
  const handlePointerDown: PointerEventHandler<HTMLDivElement> = (event) => {
    if (!group || !separatorRef.current || event.button !== 0) return;
    event.preventDefault();
    separatorRef.current.setPointerCapture(event.pointerId);
    separatorRef.current.setAttribute('data-separator', 'drag');
    // A separator on a window-scrolled page can reach past the fold: a plain focus would scroll to show all of it
    separatorRef.current.focus({ preventScroll: true });
    group.startDrag(index, event);
  };

  const handleKeyDown: KeyboardEventHandler<HTMLDivElement> = (event) => {
    const action = separatorKeys[event.key];
    if (!group || !action) return;
    event.preventDefault();
    action(group, index);
  };

  return (
    <div
      ref={separatorRef}
      // biome-ignore lint/a11y/useAriaPropsForRole: the group writes aria-valuenow once panels register (updateSeparatorAria)
      role="separator"
      aria-label={t('c:resize_panels')}
      // The bar stands upright between two side-by-side panels and moves left and right
      aria-orientation="vertical"
      tabIndex={0}
      // Callers draw focus in the bar's color: a ring has no room. `outline-hidden` keeps the forced-colors outline.
      className={cn('shrink-0 cursor-col-resize touch-none outline-hidden select-none', className)}
      style={{
        // Thins and fades while the curtain's leading edge widens to take its place (G4)
        opacity: 'calc(1 - 0.65 * var(--hint-strength, 0))',
        scale: 'calc(1 - 0.6 * var(--hint-strength, 0)) 1',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={(event) => group?.moveDrag(event)}
      onPointerUp={(event) => group?.endDrag(event)}
      onPointerCancel={(event) => group?.cancelDrag(event)}
      onKeyDown={handleKeyDown}
    />
  );
}
