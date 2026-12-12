// review:flipvanhaaren status:reviewed (2026-12-12, 8ee966cb)

export function getScrollParent(node: HTMLElement): HTMLElement | Window {
  let parent: HTMLElement | null = node;
  // biome-ignore lint/suspicious/noAssignInExpressions: required for short-circuit assignment pattern
  while ((parent = parent.parentElement)) {
    if (parent === document.body) return window;
    const overflowY = getComputedStyle(parent).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') return parent;
  }
  return window;
}

export const scrollTopOf = (scrollParent: HTMLElement | Window) =>
  scrollParent instanceof HTMLElement ? scrollParent.scrollTop : scrollParent.scrollY;

export const viewportTopOf = (scrollParent: HTMLElement | Window) =>
  scrollParent instanceof HTMLElement ? scrollParent.getBoundingClientRect().top : 0;
