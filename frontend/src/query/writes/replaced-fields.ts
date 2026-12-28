// review:unreviewed

import { hashKey } from '@tanstack/react-query';
import i18n from 'i18next';
import { stxSchema } from 'shared/sync/stx';
import { asRecord } from 'shared/utils/as-record';
import { toaster } from '~/modules/common/toaster/toaster';
import { queuedUpdateOf } from '~/query/writes/mutation-variables';

/** The value is compared beside the edit time: a field set to what the row already holds keeps the other writer's time. */
function hasReplacedField(sent: object, returned: object): boolean {
  const update = queuedUpdateOf(sent);
  const row = asRecord(returned);
  const stored = stxSchema.safeParse(row.stx).data?.fieldTimestamps;
  if (!update || !stored) return false;
  return Object.entries(update.fieldTimestamps).some(
    ([field, time]) => field in row && stored[field] > time && hashKey([row[field]]) !== hashKey([update.ops[field]]),
  );
}

/** Tells the person that another writer's later edit replaced theirs; the toaster shows a repeat once. */
export function reportReplacedFields(sent: object, returned: object): void {
  if (hasReplacedField(sent, returned)) toaster.info(i18n.t('c:edits_replaced.text'));
}
