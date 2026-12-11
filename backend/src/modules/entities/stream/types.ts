// review status:unreviewed

import type { ChannelIdColumns } from 'shared';
import type { ProductActivityEvent } from '#/lib/activity-bus';

/** A product event that the authenticated app stream turns into change frames. */
export type StreamProductEvent = ProductActivityEvent & Partial<ChannelIdColumns>;
