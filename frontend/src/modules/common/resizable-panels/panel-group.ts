// review:unreviewed

import {
  type DragState,
  distributeWidths,
  fitsAtMinWidth,
  idealWidthFactor,
  type LayoutResult,
  type PanelConfig,
  resolveLayout,
} from '~/modules/common/resizable-panels/panel-layout';
import { clearResizeHint, curtainProgress, showResizeHint } from '~/modules/common/resizable-panels/resize-hint';
import { prefersReducedMotion } from '~/utils/reduced-motion';

// Rules & visual examples → resizable-panels.md

export interface PanelEntry extends PanelConfig {
  element: HTMLElement;
}

export interface PanelGroupProps {
  /** Widths as { panelId: pixels }, read whenever a panel registers */
  defaultLayout?: Record<string, number>;
  /** Fires with the final { panelId: pixels } layout after a drag, a key step, a toggle or a refit */
  onLayoutChanged?: (layout: Record<string, number>) => void;
  /** Fires with a panel's state when the panel registers and on each change */
  onCollapseChange?: (panelId: string, collapsed: boolean) => void;
}

type DragPointer = Pick<PointerEvent, 'pointerId' | 'clientX' | 'clientY'>;

let cursorStyleSheet: CSSStyleSheet | null = null;

function setCursorOverride(cursor: string) {
  if (!cursorStyleSheet) {
    cursorStyleSheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, cursorStyleSheet];
  }
  cursorStyleSheet.replaceSync(`* { cursor: ${cursor} !important; }`);
}

function clearCursorOverride() {
  if (cursorStyleSheet) {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== cursorStyleSheet);
    cursorStyleSheet = null;
  }
}

/** How long a toggle glides the widths (T6): matches the `duration-200` on `ResizablePanel`. */
export const panelGlideDuration = 200;

// The glide, plus time for the render that swaps a panel's content after `onCollapseChange`
const swapWindowMs = panelGlideDuration + 100;

const openingTimers = new WeakMap<HTMLElement, number>();

// `data-opening` outlasts the render that swaps in the expanded content: `hint-fade-out` content mounts with it set
function markOpening(element: HTMLElement) {
  clearTimeout(openingTimers.get(element));
  element.setAttribute('data-opening', '');
  openingTimers.set(
    element,
    window.setTimeout(() => element.removeAttribute('data-opening'), swapWindowMs),
  );
}

// The open content stays faded at its open width until the collapsed content swaps in
function releaseAfterSwap(element: HTMLElement) {
  const release = () => {
    observer.disconnect();
    clearTimeout(timer);
    element.style.removeProperty('--content-opacity');
    element.style.removeProperty('--open-width');
  };
  const observer = new MutationObserver(release);
  observer.observe(element, { childList: true, subtree: true });
  const timer = window.setTimeout(release, swapWindowMs);
}

const resizeSaveDelay = 150;

/** One mounted group's panels, widths and drag; `getProps` reads the group's current props. */
export function createPanelGroup(getProps: () => PanelGroupProps) {
  let panels: PanelEntry[] = [];
  const widths: Record<string, number> = {};
  const expandedWidths: Record<string, number> = {};
  const separators = new Map<number, HTMLDivElement>();
  const unregisteredPanels = new Set<string>();
  let container: HTMLElement | null = null;
  let drag: (DragState & { pointerId: number }) | null = null;
  let panelChangePending = false;
  let resizeSaveTimer = 0;
  // T6: panels whose collapse is reported when the glide ends
  let glideRun: { closing: Set<string>; timer: number } | null = null;

  const widthOf = (panel: PanelConfig) => widths[panel.id] ?? panel.minWidth;
  const isCollapsed = (panel: PanelConfig, width = widthOf(panel)) => width <= panel.collapsedWidth;

  const applyWidths = () => {
    for (const panel of panels) panel.element.style.width = `${widthOf(panel)}px`;
    updateSeparatorAria();
  };

  // A closing panel reports at the glide's end, keeping its open content mounted and faded while the edge covers it
  const reportCollapse = (panel: PanelEntry, collapsed: boolean) => {
    const closing = glideRun?.closing;
    if (closing && collapsed) {
      closing.add(panel.id);
      panel.element.style.setProperty('--content-opacity', '0');
      return;
    }
    // Reopened before its report: the parent still shows it open
    if (closing?.delete(panel.id)) {
      panel.element.style.removeProperty('--content-opacity');
      return;
    }
    getProps().onCollapseChange?.(panel.id, collapsed);
    if (!collapsed) markOpening(panel.element);
  };

  // T6: a toggle moves every width in one eased step, from what is on screen to the widths `change` sets
  const glide = (change: () => void) => {
    if (!container || prefersReducedMotion()) return change();
    const before = new Map(panels.map((panel) => [panel.id, { width: panel.element.getBoundingClientRect().width, collapsed: isCollapsed(panel) }]));
    clearTimeout(glideRun?.timer);
    if (!glideRun) glideRun = { closing: new Set(), timer: 0 };
    const run = glideRun;
    container.setAttribute('data-gliding', '');
    change();
    // A panel that opens or closes keeps its content at its open width: its cards do not reflow while the edge moves
    for (const panel of panels) {
      const start = before.get(panel.id);
      if (start && start.collapsed !== isCollapsed(panel)) {
        panel.element.style.setProperty('--open-width', `${Math.max(start.width, widthOf(panel))}px`);
      }
    }
    // Past the transition's last frame: removing the attribute before it would cut the transition short
    run.timer = window.setTimeout(endGlide, panelGlideDuration + 50);
  };

  const endGlide = () => {
    const run = glideRun;
    if (!run) return;
    clearTimeout(run.timer);
    glideRun = null;
    container?.removeAttribute('data-gliding');
    for (const panel of panels) {
      if (!run.closing.has(panel.id)) {
        panel.element.style.removeProperty('--open-width');
        continue;
      }
      getProps().onCollapseChange?.(panel.id, true);
      releaseAfterSwap(panel.element);
    }
  };

  const setWidth = (panel: PanelEntry, width: number) => {
    const wasCollapsed = isCollapsed(panel);
    widths[panel.id] = width;

    const collapsed = isCollapsed(panel, width);
    if (wasCollapsed !== collapsed) reportCollapse(panel, collapsed);

    if (width > panel.collapsedWidth) expandedWidths[panel.id] = width;
  };

  const saveLayout = () => {
    clearTimeout(resizeSaveTimer);
    getProps().onLayoutChanged?.(getWidths());
  };

  // P1: a resize refits on every frame, and each save re-renders the parent
  const saveAfterResize = () => {
    clearTimeout(resizeSaveTimer);
    resizeSaveTimer = window.setTimeout(saveLayout, resizeSaveDelay);
  };

  const commitLayout = () => {
    applyWidths();
    updateContainerWidth();
    redistributePanels();
    saveLayout();
  };

  const applyLayoutResult = (result: LayoutResult, clientY: number) => {
    for (const panel of panels) {
      const newWidth = result.widths[panel.id];
      if (newWidth !== undefined) setWidth(panel, newWidth);
    }

    const hintedPanelIds = new Set(result.hints.map((hint) => hint.panelId));
    for (const panel of panels) {
      if (!hintedPanelIds.has(panel.id)) clearResizeHint(panel.element);
    }
    let handoff = 0;
    for (const hint of result.hints) {
      const panel = panels.find((entry) => entry.id === hint.panelId);
      if (panel) showResizeHint(panel.element, hint, clientY);
      handoff = Math.max(handoff, curtainProgress(hint));
    }
    if (drag) separators.get(drag.separatorIndex)?.style.setProperty('--hint-strength', `${handoff}`);

    applyWidths();
  };

  const getWidths = (): Record<string, number> => Object.fromEntries(panels.map((panel) => [panel.id, widthOf(panel)]));

  // Measures the parent (G6): `updateContainerWidth()` can set a min-width on the container
  const isAutoFill = (element: HTMLElement) => {
    const parentWidth = (element.parentElement ?? element).getBoundingClientRect().width;
    return fitsAtMinWidth(panels, widths, parentWidth - getSeparatorSpace());
  };

  // `toLimit` is Home/End: the victim goes to its limit in a glide (T6), collapsed
  const applyKeyboardStep = (separatorIndex: number, delta: number, toLimit = false) => {
    sortPanels();
    if (toLimit) return glide(() => stepKeyboard(separatorIndex, delta, true));
    stepKeyboard(separatorIndex, delta, false);
  };

  const stepKeyboard = (separatorIndex: number, delta: number, toLimit: boolean) => {
    const draggingLeft = delta < 0;
    const victim = panels[draggingLeft ? separatorIndex : separatorIndex + 1];
    const grower = panels[draggingLeft ? separatorIndex + 1 : separatorIndex];
    if (!victim || !grower) return;

    if (!isCollapsed(victim)) {
      const victimWidth = widthOf(victim);
      const growerWidth = widthOf(grower);
      const newVictimWidth = toLimit ? victim.collapsedWidth : Math.max(victim.minWidth, victimWidth - Math.abs(delta));
      const victimShrunk = Math.max(0, victimWidth - newVictimWidth);
      if (victimShrunk > 0) setWidth(victim, newVictimWidth);

      if (isCollapsed(grower, growerWidth)) setWidth(grower, grower.minWidth);
      else if (victimShrunk > 0) setWidth(grower, Math.max(grower.minWidth, growerWidth + victimShrunk));
    }

    commitLayout();
  };

  const togglePanel = (panelId: string) => {
    const panel = panels.find((entry) => entry.id === panelId);
    if (!panel) return;

    glide(() => {
      setWidth(panel, isCollapsed(panel) ? (expandedWidths[panelId] ?? panel.minWidth) : panel.collapsedWidth);
      commitLayout();
    });
  };

  const expandPanel = (panelId: string) => {
    const panel = panels.find((entry) => entry.id === panelId);
    if (panel && isCollapsed(panel)) togglePanel(panelId);
  };

  const toggleCollapseAtSeparator = (separatorIndex: number) => {
    sortPanels();
    const leftPanel = panels[separatorIndex];
    if (leftPanel) togglePanel(leftPanel.id);
  };

  const startDrag = (separatorIndex: number, { pointerId, clientX }: DragPointer) => {
    // The pointer sets the widths from here: a glide still running lands on its target
    endGlide();
    sortPanels();
    const collapsedAtStart = new Set<string>();
    const initialWidths: Record<string, number> = {};

    for (const panel of panels) {
      initialWidths[panel.id] = widthOf(panel);
      if (isCollapsed(panel)) collapsedAtStart.add(panel.id);
    }

    drag = { separatorIndex, startX: clientX, pointerId, autoFill: !container || isAutoFill(container), initialWidths, collapsedAtStart };

    // clientWidth leaves out the border, which the board draws in the background color
    const separatorWidth = separators.get(separatorIndex)?.clientWidth;
    if (separatorWidth) container?.style.setProperty('--separator-width', `${separatorWidth}px`);

    setCursorOverride('col-resize');
  };

  // L8: only the pointer that started the drag moves, ends or cancels it
  const moveDrag = ({ pointerId, clientX, clientY }: DragPointer) => {
    if (drag?.pointerId !== pointerId) return;
    applyLayoutResult(resolveLayout(panels, drag, clientX - drag.startX), clientY);
  };

  const endDrag = ({ pointerId }: DragPointer) => {
    if (drag?.pointerId !== pointerId) return;
    cleanupDrag();
    commitLayout();
  };

  const cancelDrag = ({ pointerId }: DragPointer) => {
    if (drag?.pointerId === pointerId) abortDrag();
  };

  const cleanupDrag = () => {
    drag = null;
    clearCursorOverride();
    container?.style.removeProperty('--separator-width');
    for (const panel of panels) clearResizeHint(panel.element);
    for (const separator of separators.values()) {
      separator.style.removeProperty('--hint-strength');
      separator.removeAttribute('data-separator');
    }
  };

  const abortDrag = () => {
    if (!drag) return;
    const { initialWidths } = drag;
    for (const panel of panels) {
      if (initialWidths[panel.id] !== undefined) setWidth(panel, initialWidths[panel.id]);
    }
    cleanupDrag();
    applyWidths();
    updateContainerWidth();
  };

  // Reordering moves panel elements without re-registering them, so every separator-index lookup re-sorts first.
  const sortPanels = () => {
    panels.sort((a, b) => {
      const position = a.element.compareDocumentPosition(b.element);
      return position & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : position & Node.DOCUMENT_POSITION_PRECEDING ? 1 : 0;
    });
  };

  const initializePanel = (entry: PanelEntry) => {
    const width = getProps().defaultLayout?.[entry.id] ?? expandedWidths[entry.id] ?? entry.minWidth;
    widths[entry.id] = width;
    getProps().onCollapseChange?.(entry.id, isCollapsed(entry, width));
    if (width > entry.collapsedWidth) expandedWidths[entry.id] = width;
  };

  // Waits a microtask, which still precedes the first paint: panels register before the group's props ref updates
  const schedulePanelChange = () => {
    if (panelChangePending) return;
    panelChangePending = true;
    queueMicrotask(() => {
      panelChangePending = false;
      if (drag) abortDrag();

      const added = [...unregisteredPanels];
      unregisteredPanels.clear();
      sortPanels();
      for (const panel of panels) {
        if (added.includes(panel.id)) initializePanel(panel);
      }
      applyWidths();
      refit();
    });
  };

  const registerPanel = (entry: PanelEntry) => {
    const existingIndex = panels.findIndex((panel) => panel.id === entry.id);
    if (existingIndex >= 0) panels[existingIndex] = entry;
    else panels.push(entry);

    unregisteredPanels.add(entry.id);
    schedulePanelChange();
  };

  const unregisterPanel = (panelId: string) => {
    panels = panels.filter((panel) => panel.id !== panelId);
    delete widths[panelId];
    unregisteredPanels.delete(panelId);
    schedulePanelChange();
  };

  const registerSeparator = (index: number, element: HTMLDivElement) => {
    separators.set(index, element);
    updateSeparatorAria();
    schedulePanelChange();
  };

  // Separators render before panels register and resizes bypass React: their value and neighbours are written here.
  const updateSeparatorAria = () => {
    sortPanels();
    for (const [index, element] of separators) {
      const left = panels[index];
      if (!left) continue;
      const right = panels[index + 1];
      const leftWidth = widthOf(left);
      const maxWidth = right ? leftWidth + widthOf(right) - right.collapsedWidth : leftWidth;
      element.setAttribute('aria-controls', right ? `${left.element.id} ${right.element.id}` : left.element.id);
      element.setAttribute('aria-valuemin', `${left.collapsedWidth}`);
      element.setAttribute('aria-valuemax', `${Math.round(maxWidth)}`);
      element.setAttribute('aria-valuenow', `${Math.round(leftWidth)}`);
    }
  };

  const unregisterSeparator = (index: number) => {
    separators.delete(index);
  };

  const getSeparatorSpace = () => {
    let separatorSpace = 0;
    for (const separator of separators.values()) {
      // A removed panel's separator stays registered until its cleanup, and a detached element's margins parse to NaN
      if (!separator.isConnected) continue;
      const style = getComputedStyle(separator);
      separatorSpace += separator.getBoundingClientRect().width + Number.parseFloat(style.marginLeft) + Number.parseFloat(style.marginRight);
    }
    return separatorSpace;
  };

  const getPanelSum = () => panels.reduce((sum, panel) => sum + widthOf(panel), 0);

  // A row that has to scroll anyway gives its panels room (G6)
  const getIdealPanelSum = () =>
    panels.reduce((sum, panel) => sum + (isCollapsed(panel) ? panel.collapsedWidth : panel.minWidth * idealWidthFactor), 0);

  const updateContainerWidth = () => {
    if (!container) return;

    if (isAutoFill(container)) {
      container.style.minWidth = '';
      return;
    }

    // max(ideal, actual) keeps panels that grew past their ideal width from being shrunk.
    const targetWidth = Math.max(getIdealPanelSum(), getPanelSum()) + getSeparatorSpace();
    container.style.minWidth = `${Math.ceil(targetWidth)}px`;
  };

  // Resizing the parent can cross the autoFill/overflow threshold
  const refit = (save = saveLayout) => {
    updateContainerWidth();
    if (redistributePanels()) save();
  };

  // Scale non-collapsed panels so their total matches the available container space.
  const redistributePanels = () => {
    if (!container) return false;

    const separatorSpace = getSeparatorSpace();
    const available = container.getBoundingClientRect().width - separatorSpace;
    if (available <= 0) return false;

    // Viewport clamp: no single panel should exceed the scroll parent's visible width
    const scrollParent = container.parentElement;
    const viewportWidth = scrollParent ? scrollParent.getBoundingClientRect().width - separatorSpace : available;

    let changed = false;
    for (const panel of panels) {
      if (widthOf(panel) > viewportWidth && viewportWidth >= panel.minWidth) {
        widths[panel.id] = viewportWidth;
        if (viewportWidth > panel.collapsedWidth) expandedWidths[panel.id] = viewportWidth;
        changed = true;
      }
    }

    const panelSum = getPanelSum();
    if (panelSum <= 0) return false;

    // R2: a pixel over would scroll the board sideways; a gap under a pixel is overflow mode's ceiled min-width
    const gap = available - panelSum;
    if (gap > -0.01 && gap < 1) {
      // The pre-pass clamp may have changed widths even when the row fits
      if (changed) {
        applyWidths();
        updateContainerWidth();
      }
      return changed;
    }

    const expandedPanels = panels.filter((panel) => !isCollapsed(panel));
    const allocated = panels.reduce((sum, panel) => sum + (isCollapsed(panel) ? widthOf(panel) : 0), 0);
    const weights = Object.fromEntries(expandedPanels.map((panel) => [panel.id, widthOf(panel)]));
    const shares = distributeWidths(expandedPanels, weights, available - allocated);

    for (const panel of expandedPanels) {
      const width = widthOf(panel);
      const newWidth = Math.min(shares[panel.id], viewportWidth);
      if (newWidth !== width) {
        widths[panel.id] = newWidth;
        if (newWidth > panel.collapsedWidth) expandedWidths[panel.id] = newWidth;
        changed = true;
      }
    }

    if (changed) {
      applyWidths();
      updateContainerWidth();
    }
    return changed;
  };

  // A ref callback: observes the container for auto-fill and its parent for fixed-min-width overflow resizing (L7)
  const observe = (element: HTMLDivElement | null) => {
    if (!element) return;
    container = element;
    const observer = new ResizeObserver(() => {
      if (!drag) refit(saveAfterResize);
    });
    observer.observe(element);
    if (element.parentElement) observer.observe(element.parentElement);
    return () => {
      observer.disconnect();
      container = null;
      // Dropped: a remount refits the stored widths to the new width anyway
      clearTimeout(resizeSaveTimer);
      clearTimeout(glideRun?.timer);
      clearCursorOverride();
    };
  };

  return {
    registerPanel,
    unregisterPanel,
    registerSeparator,
    unregisterSeparator,
    updateSeparatorAria,
    startDrag,
    moveDrag,
    endDrag,
    cancelDrag,
    applyKeyboardStep,
    toggleCollapseAtSeparator,
    togglePanel,
    expandPanel,
    observe,
  };
}

export type PanelGroup = ReturnType<typeof createPanelGroup>;
