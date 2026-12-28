// review:unreviewed

import type { ProductActivityEvent } from '#/lib/activity-bus';

/** A product event as the bus delivers it. */
export const mockProductEvent = (event: Omit<ProductActivityEvent, 'rowData' | 'trace'> & Partial<ProductActivityEvent>): ProductActivityEvent => ({
  rowData: null,
  trace: null,
  ...event,
});
