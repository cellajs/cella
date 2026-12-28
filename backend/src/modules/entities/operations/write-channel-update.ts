// review:unreviewed

import { and, eq } from 'drizzle-orm';
import type { ChannelEntityType } from 'shared';
import { AppError } from '#/core/app-error';
import type { ActorContext } from '#/core/context';
import { requirePreconditionsChecked } from '#/core/preconditions';
import { filterNoOpFields } from '#/core/stx/field-versions';
import { channelTables } from '#/db/channel-tables.gen';
import { updateStamps } from '#/db/utils/stamps';
import { dispatchMutation } from '#/lib/mutation-bus';
import { organizationColumnOf } from '#/modules/entities/entities-queries';
import type { EntityModel } from '#/tables';

/**
 * Writes the fields of `values` that differ from `row`, a channel row the enclosing transaction holds locked, and dispatches `<type>.updated`.
 * @returns The row as written, or as stored when no field differs, and whether it wrote.
 * @throws AppError 404 when the row is not in the request's organization.
 */
export async function writeChannelUpdate<T extends ChannelEntityType>(
  txCtx: ActorContext,
  channelType: T,
  row: EntityModel<T>,
  values: Partial<EntityModel<T>>,
): Promise<{ row: EntityModel<T>; written: boolean }> {
  const changed = filterNoOpFields(row, values);
  // A patch that changes no field leaves the row as stored: no stamps, no activity, the same entity tag.
  if (Object.keys(changed).length === 0) {
    requirePreconditionsChecked(txCtx, channelType);
    return { row, written: false };
  }

  const table = channelTables[channelType]();
  const [updated] = await txCtx.var.db
    .update(table)
    .set({ ...changed, ...updateStamps(txCtx.var.actor.id) })
    .where(and(eq(table.id, row.id), eq(organizationColumnOf(channelType), txCtx.var.organizationId)))
    .returning();
  if (!updated) throw new AppError(404, 'not_found', 'warn', { entityType: channelType });
  // The event's row types resolve for the type's union alone.
  const eventType: ChannelEntityType = channelType;
  await dispatchMutation(txCtx, `${eventType}.updated`, { before: [row], after: [updated] });
  // `table` is the table of `channelType`, a link the signature cannot state.
  return { row: updated as EntityModel<T>, written: true };
}
