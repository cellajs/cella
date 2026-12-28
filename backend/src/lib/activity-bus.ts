// review:unreviewed

import { EventEmitter } from 'node:events';
import { z } from '@hono/zod-openapi';
import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { ChangeEventType, EntityType, ProductEntityType } from 'shared';
import { type PermissionRowData, permissionRowDataSchema } from 'shared/sync/permission-row-data';
import { apiSpanNames, remoteParentContext, type TraceContext } from 'shared/telemetry/tracing';
import { otel } from '#/lib/tracing';
import { activitySchema, type WireActivity } from '#/modules/activities/activities-schema';
import type { CapturedModel, CapturedType } from '#/tables';
import { log } from '#/utils/logger';

/** Activity columns that differ per row of a product event; a row carries its subject as `rowData.id`. */
export const perRowActivityColumns = { id: true, actorId: true, subjectId: true, changedFields: true, stx: true, createdAt: true } as const;

/** One of the `perRowActivityColumns`. */
export type PerRowActivityColumns = keyof typeof perRowActivityColumns;

/** One product row as CDC sends it: `seq` is its sequence value, `movedFrom` a moved row's permission fields before the move. */
export const messageRowSchema = z.object({
  activityId: activitySchema.shape.id,
  actorId: activitySchema.shape.actorId,
  changedFields: activitySchema.shape.changedFields,
  stx: activitySchema.shape.stx,
  // Its channel id columns are the message's `ancestorIds`: a row cannot disagree with the place that decides who reads it.
  rowData: permissionRowDataSchema.pick({ id: true, createdBy: true, deletedAt: true, publishedAt: true }),
  seq: z.number().optional(),
  movedFrom: permissionRowDataSchema.nullable().optional(),
});

/** One product row of an event, with the activity it was recorded as. */
export interface ActivityRow extends Omit<z.infer<typeof messageRowSchema>, 'rowData'> {
  rowData: PermissionRowData;
}

/** Fields every event carries; `trace` stays internal, for OTel correlation. */
interface ActivityEventBase extends Omit<WireActivity, PerRowActivityColumns> {
  trace: TraceContext | null;
}

/** In-memory CDC event of a row that is no product: its activity and the whole row. */
export interface RowActivityEvent extends ActivityEventBase, Pick<WireActivity, PerRowActivityColumns> {
  rowData: unknown;
  rows: null;
  /** The request that wrote the change; absent on a write no request made. */
  requestId?: string;
}

/** In-memory CDC event of product rows in one place: their channel ids are equal. A row holds its permission fields and no content. */
export interface ProductActivityEvent extends ActivityEventBase {
  entityType: ProductEntityType;
  organizationId: string;
  rowData: null;
  rows: ActivityRow[];
}

export type ActivityEvent = RowActivityEvent | ProductActivityEvent;

/** The event a listener of `T` receives: the event of a product type carries rows. */
export type ActivityEventOf<T extends ChangeEventType> = T extends `${ProductEntityType}.${string}` ? ProductActivityEvent : RowActivityEvent;

/**
 * The typed row of an event that is no product; a product event has no whole row, only `rows`.
 * @returns The row, or undefined when the event is of another type.
 */
export function getEventRow<T extends Exclude<CapturedType, ProductEntityType>>(
  event: RowActivityEvent,
  capturedType: T,
): CapturedModel<T> | undefined {
  const ofCapturedType = event.entityType === capturedType || event.resourceType === capturedType;
  return ofCapturedType ? (event.rowData as CapturedModel<T>) : undefined;
}

type ActivityListener<T extends ChangeEventType> = (event: ActivityEventOf<T>) => void | Promise<void>;

const tracer = trace.getTracer('app-sync');

const cdcMessagesReceived = otel.meterProvider.getMeter('app-sync').createCounter('sync.cdc.messages_received', {
  description: 'Messages received from CDC over its socket',
  unit: '{message}',
});

/** Distributes the CDC events the socket receives to in-process listeners and stream subscribers. */
class ActivityBus {
  private readonly emitter = new EventEmitter().setMaxListeners(100);

  on<T extends ChangeEventType>(eventType: T, listener: ActivityListener<T>): this {
    this.emitter.on(eventType, listener);
    return this;
  }

  once<T extends ChangeEventType>(eventType: T, listener: ActivityListener<T>): this {
    this.emitter.once(eventType, listener);
    return this;
  }

  off<T extends ChangeEventType>(eventType: T, listener: ActivityListener<T>): this {
    this.emitter.off(eventType, listener);
    return this;
  }

  emit(event: ActivityEvent): void {
    const { subjectId, entityType }: { subjectId?: string | null; entityType: EntityType | null } = event;
    const span = tracer.startSpan(apiSpanNames.activityBusReceive, {}, event.trace ? remoteParentContext(event.trace) : undefined);
    span.setAttribute('event.type', event.type);
    if (subjectId) span.setAttribute('event.subject_id', subjectId);
    if (entityType) span.setAttribute('event.entity_type', entityType);

    cdcMessagesReceived.add(1, { entity_type: entityType || 'unknown' });

    this.emitter.emit(event.type, event);
    log.trace('ActivityBus emitted event', { type: event.type });

    span.setStatus({ code: SpanStatusCode.OK });
    span.end();
  }
}

/** The process's one activity bus. */
export const activityBus = new ActivityBus();
