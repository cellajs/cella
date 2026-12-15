// review:reviewed by:flipvanhaaren (2026-12-12, deb6b966)

/**
 * Focus on mount takes one mechanism for each moment:
 * - a field focused as an overlay opens is marked `data-autofocus`, which the overlay skips after a touch;
 * - a field on a page that loads takes `autoFocus={!isTouchInteraction()}`;
 * - a field that mounts in place after a person's action takes `autoFocus`;
 * - a container that holds focus once the element that had it is gone takes this ref callback, whose stable reference React calls on mount only.
 */
export const focusOnMount = (node: HTMLElement | null) => node?.focus();
