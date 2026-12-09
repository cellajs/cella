import type { Table } from 'drizzle-orm';
import type { TrackedEventType } from 'shared';
import type { ActorContext } from '#/core/context';
import { type SecretColumnsIn, withoutSecretColumns } from '#/db/utils/served-columns';
import { onBackendModuleRegister } from '#/lib/module';
import { entityTables, resourceTables, type TrackedModel, type TrackedTable, type TrackedType } from '#/tables';

type SubjectOf<E extends TrackedEventType> = E extends `${infer T extends TrackedType}.${string}` ? T : never;

/** A row of `T` as a handler gets it: without its table's secret columns. */
export type HandedRow<T extends TrackedType> = T extends TrackedType ? Omit<TrackedModel<T>, SecretColumnsIn<TrackedTable<T>>> : never;

/**
 * An event's batched rows: `before` and `after` index-aligned for updates, `before` alone for deletes.
 * `changedFields` names the fields each update accepted, aligned with `after`; a server-driven write sends none.
 */
export interface MutationPayload<E extends TrackedEventType = TrackedEventType> {
  before?: HandedRow<SubjectOf<E>>[];
  after?: HandedRow<SubjectOf<E>>[];
  changedFields?: string[][];
}

/** A module's reaction to one event, awaited inside the request that dispatched it. */
export type MutationHandler<E extends TrackedEventType = TrackedEventType> = (ctx: ActorContext, payload: MutationPayload<E>) => Promise<void>;

const handlers = new Map<TrackedEventType, MutationHandler[]>();

onBackendModuleRegister((module) => {
  for (const entry of Object.entries(module.onMutation ?? {})) {
    // Stored under its own event, a handler is called only with that event's rows.
    const [event, handler] = entry as [TrackedEventType, MutationHandler];
    handlers.set(event, [...(handlers.get(event) ?? []), handler]);
  }
});

let trackedTables: Map<string, Table> | undefined;

const tableOf = (event: TrackedEventType): Table => {
  trackedTables ??= new Map(Object.entries({ ...entityTables, ...resourceTables }));
  const table = trackedTables.get(event.slice(0, event.indexOf('.')));
  if (!table) throw new Error(`[mutation-bus] ${event} names no tracked table`);
  return table;
};

/**
 * Awaits handlers in registration order and rejects on the first error; a transactional ctx joins the write.
 * A channel's `.updated` runs in the write's `includeDeleted` transaction: a handler reaches soft-deleted rows too.
 */
export async function dispatchMutation<E extends TrackedEventType>(ctx: ActorContext, event: E, payload: MutationPayload<E> = {}): Promise<void> {
  const eventHandlers = handlers.get(event);
  if (!eventHandlers) return;
  const table = tableOf(event);
  // Cast: a row loses only the columns its `HandedRow` type already leaves out.
  const hand = (rows: HandedRow<SubjectOf<E>>[]) => rows.map((row) => withoutSecretColumns(table, row)) as HandedRow<SubjectOf<E>>[];
  const { before, after } = payload;
  const handed = { ...payload, ...(before && { before: hand(before) }), ...(after && { after: hand(after) }) };
  for (const handler of eventHandlers) await handler(ctx, handed);
}
