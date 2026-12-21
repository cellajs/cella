// review:unreviewed

import type { Table } from 'drizzle-orm';
import type { ActivityVerb, ChannelEntityType, ProductEntityType } from 'shared';
import type { DbContext, OrgContext } from '#/core/context';
import { type SecretColumnsIn, withoutSecretColumns } from '#/db/utils/served-columns';
import { type CapturedModel, type CapturedTable, type CapturedType, entityTables, resourceTables } from '#/tables';

/**
 * A write of who belongs to a channel: a membership given or ended on its own, and an invitation made. A membership
 * that ends with its channel, its user or its tenant dispatches none, and neither does a change of role.
 */
type MembershipEventType = 'membership.created' | 'membership.deleted' | 'invitation.created';

/** An event the bus carries: each create, update and delete of a channel or product dispatches its own, and so does each `MembershipEventType`. */
type MutationEventType = `${ChannelEntityType | ProductEntityType}.${ActivityVerb}` | MembershipEventType;

type SubjectOf<E extends MutationEventType> = E extends `${infer T extends CapturedType}.${string}` ? T : never;

/**
 * The context a handler gets: the write's transaction, and no actor, since the retention job, a sign-in and a storage
 * callback write too. An organization's create runs as its creator inside the new organization.
 */
type MutationContext<E extends MutationEventType> = E extends 'organization.created' ? OrgContext : DbContext;

/** A row of `T` as a handler gets it: without its table's secret columns. */
type HandedRow<T extends CapturedType> = T extends CapturedType ? Omit<CapturedModel<T>, SecretColumnsIn<CapturedTable<T>>> : never;

type HandedRows<E extends MutationEventType> = HandedRow<SubjectOf<E>>[];

/** The rows of an event, index-aligned: `after` for a create, `before` and `after` for an update, `before` for a delete. */
export type MutationRows<E extends MutationEventType = MutationEventType> = [E] extends [`${string}.updated`]
  ? { before: HandedRows<E>; after: HandedRows<E> }
  : [E] extends [`${string}.created`]
    ? { after: HandedRows<E> }
    : [E] extends [`${string}.deleted`]
      ? { before: HandedRows<E> }
      : { before?: HandedRows<E>; after?: HandedRows<E> };

/** A module's reaction to one event, awaited inside the write that dispatched it. */
export type MutationHandler<E extends MutationEventType = MutationEventType> = (ctx: MutationContext<E>, rows: MutationRows<E>) => Promise<void>;

const handlers = new Map<MutationEventType, MutationHandler[]>();

/** Adds a module's reaction to `event`; several modules may react to one event. */
export function onMutation<E extends MutationEventType>(event: E, handler: MutationHandler<E>): void {
  // Stored under its own event, a handler is called only with that event's rows.
  handlers.set(event, [...(handlers.get(event) ?? []), handler as MutationHandler]);
}

let capturedTables: Map<string, Table> | undefined;

const tableOf = (event: MutationEventType): Table => {
  capturedTables ??= new Map(Object.entries({ ...entityTables, ...resourceTables }));
  const table = capturedTables.get(event.slice(0, event.indexOf('.')));
  if (!table) throw new Error(`[mutation-bus] ${event} names no captured table`);
  return table;
};

/**
 * Awaits handlers in registration order and rejects on the first error; a transactional ctx joins the write.
 * A channel's `.updated` runs in the write's `includeDeleted` transaction: a handler reaches soft-deleted rows too.
 */
export async function dispatchMutation<E extends MutationEventType>(ctx: MutationContext<E>, event: E, rows: MutationRows<E>): Promise<void> {
  const eventHandlers = handlers.get(event);
  if (!eventHandlers) return;
  const table = tableOf(event);
  // Cast: a row loses only the columns its `HandedRow` type already leaves out.
  const hand = (side: HandedRows<E>) => side.map((row) => withoutSecretColumns(table, row)) as HandedRows<E>;
  const { before, after }: { before?: HandedRows<E>; after?: HandedRows<E> } = rows;
  const handed = { ...rows, ...(before && { before: hand(before) }), ...(after && { after: hand(after) }) };
  for (const handler of eventHandlers) await handler(ctx, handed);
}
