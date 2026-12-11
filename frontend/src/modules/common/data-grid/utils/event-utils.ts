// review status:unreviewed

import type { CellEvent } from '../types';

export function createCellEvent<E extends React.SyntheticEvent<HTMLDivElement>>(event: E): CellEvent<E> {
  let defaultPrevented = false;

  return Object.create(event, {
    // React keeps propagation and default state on its own event object: these calls must reach it.
    preventDefault: {
      value() {
        event.preventDefault();
      },
    },
    stopPropagation: {
      value() {
        event.stopPropagation();
      },
    },
    preventGridDefault: {
      value() {
        defaultPrevented = true;
      },
    },
    isGridDefaultPrevented: {
      value() {
        return defaultPrevented;
      },
    },
  });
}
