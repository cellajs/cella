import { EventEmitter } from 'node:events';
import { z } from '@hono/zod-openapi';
import { SpanStatusCode } from '@opentelemetry/api';
import type { ProductEntityType, TrackedEventType } from 'shared';
import { permissionRowDataSchema } from 'shared/sync/permission-row-data';
import type { TraceContext } from 'shared/telemetry/tracing';
import { eventAttrs, recordMessageReceived, startSyncSpan, syncSpanNames } from '#/lib/sync-metrics';
import { activitySchema, type WireActivity } from '#/modules/activities/activities-schema';
import type { TrackedModel, TrackedType } from '#/tables';
import { log } from '#/utils/logger';

/** Activity columns that differ per row of a product event; a row carries its subject as `rowData.id`. */
export const ownActivityColumns = { id: true, actorId: true, subjectId: true, changedFields: true, stx: true, createdAt: true } as const;

/** One of the `ownActivityColumns`. */
export type OwnActivityColumns = keyof typeof ownActivityColumns;

/** One product row: `seq` is its org-sequence position, `movedFrom` a moved row's permission fields before the move. */
export const messageRowSchema = z.object({
  activityId: activitySchema.shape.id,
  actorId: activitySchema.shape.actorId,
  changedFields: activitySchema.shape.changedFields,
  stx: activitySchema.shape.stx,
  rowData: permissionRowDataSchema,
  seq: z.number().optional(),
  movedFrom: permissionRowDataSchema.nullable().optional(),
});

/** One product row of an event, with the activity it was recorded as. */
export type ActivityRow = z.infer<typeof messageRowSchema>;

/** Fields every event carries; `trace` stays internal, for OTel correlation. */
interface ActivityEventBase extends Omit<WireActivity, OwnActivityColumns> {
  trace: TraceContext | null;
}

/** In-memory CDC event of a row that is no product: its activity and the whole row. */
export interface RowActivityEvent extends ActivityEventBase, Pick<WireActivity, OwnActivityColumns> {
  rowData: unknown;
  rows: null;
  /** Versions of the signals this change moved: empty when it moved none, absent when delivered again. */
  signalVersions?: Record<string, number>;
  /** On deleting a channel below the organization: its members, whose memberships send no event of their own. */
  formerMemberIds?: string[];
}

/** In-memory CDC event of product rows one audience may read; a row holds its permission fields and no content. */
export interface ProductActivityEvent extends ActivityEventBase {
  entityType: ProductEntityType;
  organizationId: string;
  tenantId: string;
  rowData: null;
  rows: ActivityRow[];
}

export type ActivityEvent = RowActivityEvent | ProductActivityEvent;

/** The event a listener of `T` receives: the event of a product type carries rows. */
export type ActivityEventOf<T extends TrackedEventType> = T extends `${ProductEntityType}.${string}` ? ProductActivityEvent : RowActivityEvent;

/**
 * The typed row of an event that is no product; a product event has no whole row, only `rows`.
 * @returns The row, or undefined when the event is of another type.
 */
export function getEventData<T extends Exclude<TrackedType, ProductEntityType>>(
  event: RowActivityEvent,
  trackedType: T,
): TrackedModel<T> | undefined {
  const ofTrackedType = event.entityType === trackedType || event.resourceType === trackedType;
  return ofTrackedType ? (event.rowData as TrackedModel<T>) : undefined;
}

type EventHandler<T extends TrackedEventType> = (event: ActivityEventOf<T>) => void | Promise<void>;

/** Distributes the CDC events the socket receives to in-process handlers and stream subscribers. */
class ActivityBus {
  private emitter = new EventEmitter().setMaxListeners(100);

  on<T extends TrackedEventType>(eventType: T, handler: EventHandler<T>): this {
    this.emitter.on(eventType, handler);
    return this;
  }

  once<T extends TrackedEventType>(eventType: T, handler: EventHandler<T>): this {
    this.emitter.once(eventType, handler);
    return this;
  }

  off<T extends TrackedEventType>(eventType: T, handler: EventHandler<T>): this {
    this.emitter.off(eventType, handler);
    return this;
  }

  emit(event: ActivityEvent): void {
    const span = startSyncSpan(syncSpanNames.activityBusReceive, eventAttrs(event), event.trace);

    recordMessageReceived(event.entityType || 'unknown');

    this.emitter.emit(event.type, event);
    log.trace('ActivityBus emitted event', { type: event.type });

    span.setStatus({ code: SpanStatusCode.OK });
    span.end();
  }
}

/** The process's one activity bus. */
export const activityBus = new ActivityBus();
