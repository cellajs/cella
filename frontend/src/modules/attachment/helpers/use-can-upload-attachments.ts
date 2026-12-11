// review status:unreviewed

import { appConfig, isSwitchOn } from 'shared';
import type { EnrichedChannel } from '~/modules/entities/types';
import { useCan } from '~/modules/entities/use-can';

/** A channel update grant does not imply an attachment create grant. */
export function useCanUploadAttachments(channel: EnrichedChannel) {
  const can = useCan();
  const targeted = appConfig.attachmentUploadTargets.some((type) => type === channel.entityType);
  return isSwitchOn({ product: 'attachment' }) && targeted && can('create', 'attachment', channel);
}
