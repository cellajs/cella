// review:unreviewed

import type { KeyboardEvent } from 'react';

const tabbableSelector =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex], [contenteditable="true"]';

/** As an `onKeyDown` handler, wraps Tab from either end of the element's tabbable elements to the other end, like a modal focus trap. */
export function wrapTab(event: KeyboardEvent<HTMLElement>) {
  const popup = event.currentTarget;
  // A popover portaled out of the sheet handles its own Tab
  if (event.key !== 'Tab' || event.defaultPrevented || !(event.target instanceof Node) || !popup.contains(event.target)) return;

  const tabbables = [...popup.querySelectorAll<HTMLElement>(tabbableSelector)].filter(
    (el) => el.tabIndex >= 0 && !el.closest('[inert]') && el.checkVisibility(),
  );
  const first = tabbables[0];
  const last = tabbables.at(-1);
  if (!first || !last) return;

  // Focus can sit on an untabbable element too, such as the sheet's focus target ahead of its first stop
  const isBefore = (el: Node) => !!(first.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
  const isAfter = (el: Node) => !!(last.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  const target = event.target;
  const leavesStart = event.shiftKey && (target === first || isBefore(target));
  const leavesEnd = !event.shiftKey && (target === last || isAfter(target));
  if (!leavesStart && !leavesEnd) return;

  event.preventDefault();
  (leavesStart ? last : first).focus();
}
