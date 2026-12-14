// review:unreviewed

import { hashKey, type Mutation } from '@tanstack/react-query';
import i18n from 'i18next';
import { hlcSourceOf } from 'shared/sync/hlc';
import { stxSchema } from 'shared/sync/stx';
import { isRecord } from 'shared/utils/as-record';
import { toaster } from '~/modules/common/toaster/toaster';
import { isOverwrittenInFold } from '~/query/writes/batched-update';
import { isReplayed, queuedUpdateOf } from '~/query/writes/mutation-variables';

/** A field a later edit in the same request named is that edit's to judge: set back, it keeps the stored stamp. */
function replacedFieldsOf(variables: unknown, data: unknown): string[] {
  const queued = isReplayed(variables) ? queuedUpdateOf(variables) : null;
  if (!queued || !isRecord(data)) return [];
  const stored = stxSchema.safeParse(data.stx).data?.fieldTimestamps;
  if (!stored) return [];
  const fromAnotherSource = (field: string, stamp: string) => {
    const kept = stored[field];
    return typeof kept !== 'string' || hlcSourceOf(kept) !== hlcSourceOf(stamp);
  };
  return Object.entries(queued.fieldTimestamps)
    .filter(([field]) => field in data && !isOverwrittenInFold(variables, field))
    .filter(([field, stamp]) => fromAnotherSource(field, stamp) && hashKey([data[field]]) !== hashKey([queued.ops[field]]))
    .map(([field]) => field);
}

/** Tells the person another writer replaced a field a replayed update sent; the toaster shows a repeat once. */
export function reportReplacedFields(mutation: Mutation<unknown, unknown, unknown>, data: unknown): void {
  if (replacedFieldsOf(mutation.state.variables, data).length > 0) toaster.info(i18n.t('c:offline_edits_replaced.text'));
}
