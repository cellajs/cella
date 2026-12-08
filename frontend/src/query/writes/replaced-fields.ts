import { hashKey, type Mutation } from '@tanstack/react-query';
import i18n from 'i18next';
import { hlcSourceOf } from 'shared/sync/hlc';
import { isRecord } from 'shared/utils/as-record';
import { toaster } from '~/modules/common/toaster/toaster';
import { isOverwrittenInFold } from '~/query/writes/batched-update';
import { isReplayed, queuedUpdateOf } from '~/query/writes/mutation-variables';

/**
 * The scalar fields a replayed update sent that the stored row holds from another writer: stamped by another source,
 * with another value. A field a later edit of the same request named is that edit's to judge: set back to the stored
 * value, it writes nothing and the row keeps the stamp it had.
 */
function replacedFieldsOf(variables: unknown, data: unknown): string[] {
  const queued = isReplayed(variables) ? queuedUpdateOf(variables) : null;
  if (!queued || !isRecord(data) || !isRecord(data.stx) || !isRecord(data.stx.fieldTimestamps)) return [];
  const stored = data.stx.fieldTimestamps;
  const fromAnotherSource = (field: string, stamp: string) => {
    const kept = stored[field];
    return typeof kept !== 'string' || hlcSourceOf(kept) !== hlcSourceOf(stamp);
  };
  return Object.entries(queued.fieldTimestamps)
    .filter(([field]) => field in data && !isOverwrittenInFold(variables, field))
    .filter(([field, stamp]) => fromAnotherSource(field, stamp) && hashKey([data[field]]) !== hashKey([queued.ops[field]]))
    .map(([field]) => field);
}

/** Tells the person when another writer replaced a field a replayed update sent; the toaster shows a repeated sentence once. */
export function reportReplacedFields(mutation: Mutation<unknown, unknown, unknown>, data: unknown): void {
  if (replacedFieldsOf(mutation.state.variables, data).length > 0) toaster.info(i18n.t('c:offline_edits_replaced.text'));
}
