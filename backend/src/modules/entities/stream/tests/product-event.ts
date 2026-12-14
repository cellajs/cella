// review:unreviewed

import type { ProductActivityEvent } from '#/lib/activity-bus';
import type { StreamProductEvent } from '../types';

/** A product event as the bus delivers it; cast: the activity columns a test leaves out go unread. */
export const mockProductEvent = (
  event: Pick<ProductActivityEvent, 'type' | 'action' | 'entityType' | 'tenantId' | 'organizationId' | 'rows'> & Partial<StreamProductEvent>,
): StreamProductEvent => event as StreamProductEvent;
