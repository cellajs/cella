// review:unreviewed

import { EventEmitter } from 'node:events';
import { z } from '@hono/zod-openapi';
import { SpanStatusCode } from '@opentelemetry/api';
import type { ChangeEventType, ProductEntityType } from 'shared';
import { permissionRowDataSchema } from 'shared/sync/permission-row-data';
import type { TraceContext } from 'shared/telemetry/tracing';
import { eventAttributes, recordMessageReceived, startSyncSpan, syncSpanNames } from '#/lib/sync-metrics';
import { activitySchema, type WireActivity } from '#/modules/activities/activities-schema';
import type { CapturedModel, CapturedType } from '#/tables';
import { log } from '#/utils/logger';

/** Activity columns that differ per row of a product event; a row carries its subject as `rowData.id`. */
export const perRowActivityColumns = { id: true, actorId: true, subjectId: true, changedFields: true, stx: true, createdAt: true } as const;

/** One of the `perRowActivityColumns`. */
export type PerRowActivityColumns = keyof typeof perRowActivityColumns;

/** One product row: `seq` is its sequence value, `movedFrom` a moved row's permission fields before the move. */
export const activityRowSchema = z.object({
  activityId: activitySchema.shape.id,
  actorId: activitySchema.shape.actorId,
  changedFields: activitySchema.shape.changedFields,
  stx: activitySchema.shape.stx,
  rowData: permissionRowDataSchema,
  seq: z.number().optional(),
  movedFrom: permissionRowDataSchema.nullable().optional(),
});

/** One product row of an event, with the activity it was recorded as. */
export type ActivityRow = z.infer<typeof activityRowSchema>;

/** Fields every event carries; `trace` stays internal, for OTel correlation. */
interface ActivityEventBase extends Omit<WireActivity, PerRowActivityColumns> {
  trace: TraceContext | null;
}

/** In-memory CDC event of a row that is no product: its activity and the whole row. */
export interface RowActivityEvent extends ActivityEventBase, Pick<WireActivity, PerRowActivityColumns> {
  rowData: unknown;
  rows: null;
  signalVersions?: Record<string, number>;
  /** The request that wrote the change; absent on a write no request made. */
  requestId?: string;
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
    const span = startSyncSpan(syncSpanNames.activityBusReceive, eventAttributes(event), event.trace);

    recordMessageReceived(event.entityType || 'unknown');

    this.emitter.emit(event.type, event);
    log.trace('ActivityBus emitted event', { type: event.type });

    span.setStatus({ code: SpanStatusCode.OK });
    span.end();
  }
}

/** The process's one activity bus. */
export const activityBus = new ActivityBus();
