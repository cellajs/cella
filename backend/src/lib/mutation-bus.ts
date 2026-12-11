// review status:unreviewed

import type { Table } from 'drizzle-orm';
import type { ActivityVerb, ChannelEntityType, ProductEntityType } from 'shared';
import type { ActorContext, OrgContext } from '#/core/context';
import { type SecretColumnsIn, withoutSecretColumns } from '#/db/utils/served-columns';
import { entityTables, type TrackedModel, type TrackedTable, type TrackedType } from '#/tables';

/** An event the bus carries: each create, update and delete of a channel or product dispatches its own. */
type MutationEventType = `${ChannelEntityType | ProductEntityType}.${ActivityVerb}`;

type SubjectOf<E extends MutationEventType> = E extends `${infer T extends TrackedType}.${string}` ? T : never;

/** The context a handler gets: an organization's create runs as its creator inside the new organization. */
type MutationContext<E extends MutationEventType> = E extends 'organization.created' ? OrgContext : ActorContext;

/** A row of `T` as a handler gets it: without its table's secret columns. */
export type HandedRow<T extends TrackedType> = T extends TrackedType ? Omit<TrackedModel<T>, SecretColumnsIn<TrackedTable<T>>> : never;

/**
 * An event's batched rows: `before` and `after` index-aligned for updates, `before` alone for deletes.
 * `changedFields` names the fields each product update accepted, aligned with `after`; a channel update sends none,
 * and so does a write of fields only the server writes.
 */
export interface MutationRows<E extends MutationEventType = MutationEventType> {
  before?: HandedRow<SubjectOf<E>>[];
  after?: HandedRow<SubjectOf<E>>[];
  changedFields?: string[][];
}

/** A module's reaction to one event, awaited inside the request that dispatched it. */
export type MutationHandler<E extends MutationEventType = MutationEventType> = (ctx: MutationContext<E>, rows: MutationRows<E>) => Promise<void>;

const handlers = new Map<MutationEventType, MutationHandler[]>();

/** Adds a module's reaction to `event`; several modules may react to one event. */
export function onMutation<E extends MutationEventType>(event: E, handler: MutationHandler<E>): void {
  // Stored under its own event, a handler is called only with that event's rows.
  handlers.set(event, [...(handlers.get(event) ?? []), handler as MutationHandler]);
}

let trackedTables: Map<string, Table> | undefined;

const tableOf = (event: MutationEventType): Table => {
  trackedTables ??= new Map(Object.entries(entityTables));
  const table = trackedTables.get(event.slice(0, event.indexOf('.')));
  if (!table) throw new Error(`[mutation-bus] ${event} names no tracked table`);
  return table;
};

/**
 * Awaits handlers in registration order and rejects on the first error; a transactional ctx joins the write.
 * A channel's `.updated` runs in the write's `includeDeleted` transaction: a handler reaches soft-deleted rows too.
 */
export async function dispatchMutation<E extends MutationEventType>(ctx: MutationContext<E>, event: E, rows: MutationRows<E> = {}): Promise<void> {
  const eventHandlers = handlers.get(event);
  if (!eventHandlers) return;
  const table = tableOf(event);
  // Cast: a row loses only the columns its `HandedRow` type already leaves out.
  const hand = (side: HandedRow<SubjectOf<E>>[]) => side.map((row) => withoutSecretColumns(table, row)) as HandedRow<SubjectOf<E>>[];
  const { before, after } = rows;
  const handed = { ...rows, ...(before && { before: hand(before) }), ...(after && { after: hand(after) }) };
  for (const handler of eventHandlers) await handler(ctx, handed);
}
