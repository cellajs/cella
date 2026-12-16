// review:unreviewed

import { hashKey } from '@tanstack/react-query';
import i18n from 'i18next';
import { hlcSourceOf } from 'shared/sync/hlc';
import { stxSchema } from 'shared/sync/stx';
import { asRecord } from 'shared/utils/as-record';
import { toaster } from '~/modules/common/toaster/toaster';
import { isReplayed, queuedUpdateOf } from '~/query/writes/mutation-variables';

/** The value is compared beside the stamp: a field set to what the row already holds keeps the other writer's stamp. */
function replacedFieldsOf(sent: object, answered: object): string[] {
  const update = isReplayed(sent) ? queuedUpdateOf(sent) : null;
  const row = asRecord(answered);
  const stored = stxSchema.safeParse(row.stx).data?.fieldTimestamps;
  if (!update || !stored) return [];
  const fromAnotherSource = (field: string, stamp: string) => {
    const kept = stored[field];
    return typeof kept !== 'string' || hlcSourceOf(kept) !== hlcSourceOf(stamp);
  };
  return Object.entries(update.fieldTimestamps)
    .filter(([field]) => field in row)
    .filter(([field, stamp]) => fromAnotherSource(field, stamp) && hashKey([row[field]]) !== hashKey([update.ops[field]]))
    .map(([field]) => field);
}

/** Tells the person another writer replaced a field a replayed update sent; the toaster shows a repeat once. */
export function reportReplacedFields(sent: object, answered: object): void {
  if (replacedFieldsOf(sent, answered).length > 0) toaster.info(i18n.t('c:offline_edits_replaced.text'));
}
