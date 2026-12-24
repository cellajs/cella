// review:unreviewed

import { hashKey } from '@tanstack/react-query';
import i18n from 'i18next';
import { hlcSourceOf } from 'shared/sync/hlc';
import { stxSchema } from 'shared/sync/stx';
import { asRecord } from 'shared/utils/as-record';
import { toaster } from '~/modules/common/toaster/toaster';
import { queuedUpdateOf } from '~/query/writes/mutation-variables';

/** The value is compared beside the HLC timestamp: a field set to what the row already holds keeps the other writer's HLC timestamp. */
function replacedFieldsOf(sent: object, returned: object): string[] {
  const update = queuedUpdateOf(sent);
  const row = asRecord(returned);
  const stored = stxSchema.safeParse(row.stx).data?.fieldTimestamps;
  if (!update || !stored) return [];
  const fromAnotherSource = (field: string, timestamp: string) => {
    const kept = stored[field];
    return typeof kept !== 'string' || hlcSourceOf(kept) !== hlcSourceOf(timestamp);
  };
  return Object.entries(update.fieldTimestamps)
    .filter(([field]) => field in row)
    .filter(([field, timestamp]) => fromAnotherSource(field, timestamp) && hashKey([row[field]]) !== hashKey([update.ops[field]]))
    .map(([field]) => field);
}

/** Tells the person that another writer's later edit replaced theirs; the toaster shows a repeat once. */
export function reportReplacedFields(sent: object, returned: object): void {
  if (replacedFieldsOf(sent, returned).length > 0) toaster.info(i18n.t('c:edits_replaced.text'));
}
