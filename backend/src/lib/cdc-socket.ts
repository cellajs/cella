// review:unreviewed

import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import type { TraceContext } from 'shared/telemetry/tracing';
import { isRecord } from 'shared/utils/as-record';
import { type WebSocket, WebSocketServer } from 'ws';
import { serviceSecret } from '#/env';
import { type ActivityEvent, activityBus, activityRowSchema, perRowActivityColumns } from '#/lib/activity-bus';
import type { CdcSocketSnapshot, HealthStatus } from '#/lib/health-grades';
import { activitySchema } from '#/modules/activities/activities-schema';
import { resyncStreams } from '#/modules/entities/helpers/session-streams';
import { log } from '#/utils/logger';
import { safeEqual } from '#/utils/safe-equal';

const rowDataSchema = z.record(z.string(), z.unknown());

const messageTraceSchema = z.object({
  traceId: z.string(),
  spanId: z.string(),
  traceFlags: z.number().optional(),
  cdcTimestamp: z.number(),
  lsn: z.string().optional(),
}) satisfies z.ZodType<TraceContext>;

/** A CDC message: the product rows one audience may read, or the whole row of a change that is no product. */
const cdcMessageSchema = z.union([
  z.object({
    activity: activitySchema
      .omit(perRowActivityColumns)
      .extend({ entityType: z.enum(appConfig.productEntityTypes), organizationId: z.string(), tenantId: z.string() }),
    rows: z.array(activityRowSchema).min(1),
    _trace: messageTraceSchema.optional(),
  }),
  z.object({
    activity: activitySchema.extend({ subjectId: z.string().nullable() }),
    rowData: rowDataSchema,
    movedFrom: rowDataSchema.nullable().optional(),
    signalCounters: z.record(z.string(), z.number().int()).optional(),
    requestId: z.string().optional(),
    _trace: messageTraceSchema.optional(),
  }),
]);

export type CdcMessage = z.infer<typeof cdcMessageSchema>;

/** A message as CDC builds it, before the parse. */
export type CdcMessageInput = z.input<typeof cdcMessageSchema>;

function eventOf(message: CdcMessage): ActivityEvent {
  const trace = message._trace ?? null;
  if ('rows' in message) return { ...message.activity, rows: message.rows, rowData: null, trace };
  const { rowData, signalCounters, requestId } = message;
  return { ...message.activity, rowData, rows: null, signalCounters, requestId, trace };
}

/** CDC reports its health several times within this span: a connection silent this long is dead. */
const idleTimeoutMs = 90_000;

/** Why an upgrade's `x-cdc-secret` is refused, or undefined when it matches `CDC_SECRET`. */
export function cdcSecretRefusal(presented: string | string[] | undefined): string | undefined {
  let expected: string;
  try {
    expected = serviceSecret('CDC_SECRET');
  } catch {
    return 'CDC_SECRET not configured';
  }
  return typeof presented === 'string' && safeEqual(presented, expected) ? undefined : 'invalid secret';
}

/** CDC's health report; only `status` and `reasons` are required: a report from another release must still parse. */
const cdcHealthReportSchema = z.object({
  status: z.enum(['healthy', 'degraded', 'unhealthy'] satisfies HealthStatus[]),
  /** Stable identifiers of why CDC is not healthy; empty when healthy. */
  reasons: z.array(z.string()),
  /** Diagnosis for a person; `failure` is the failure CDC reads again from. */
  details: z.looseObject({ replication: z.string().optional(), failure: z.record(z.string(), z.unknown()).nullable().optional() }).optional(),
  /** Generation of the sync books: it moves when CDC rebuilt them. */
  generation: z.number().optional(),
});

/** CDC's parsed health report. */
export type CdcHealthReport = z.infer<typeof cdcHealthReportSchema>;

/** How long CDC may stop reading before clients are told; a restart, a deploy or reading again after a failed flush is shorter. */
const cdcAwayAfterMs = 60_000;

/** `health` is null when the report's shape could not be read. */
interface ReceivedHealthReport {
  health: CdcHealthReport | null;
  receivedAt: Date;
}

/** The API's end of the CDC socket, holding one active connection. */
class CdcSocket {
  private wss: WebSocketServer | null = null;
  private currentConnection: WebSocket | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private lastMessageAt: Date | null = null;
  private messagesReceived = 0;
  private parseErrors = 0;
  private cdcHealth: ReceivedHealthReport | null = null;
  private generation: number | null = null;
  /** Since when CDC has not read for this process, starting at boot; null while it reads. */
  private notReadingSince: number | null = Date.now();

  /** Takes an upgrade the internal listener already authenticated. */
  accept(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss ??= new WebSocketServer({ noServer: true });
    this.wss.handleUpgrade(request, socket, head, (ws) => this.handleConnection(ws));
  }

  /** Takes a connection in place of the active one; only the active connection may change the state held here. */
  private handleConnection(ws: WebSocket): void {
    const replaced = this.currentConnection;
    this.currentConnection = ws;
    // The health report and the reading state belong to the connection they arrived on.
    this.cdcHealth = null;
    this.noteReading(false);
    this.resetIdleTimer();

    if (replaced) {
      log.info('Replacing existing CDC connection');
      replaced.close(1000, 'Replaced by new connection');
    }

    log.info('CDC connected via WebSocket');

    ws.on('message', (data) => {
      if (ws !== this.currentConnection) return;
      this.resetIdleTimer();
      this.receiveMessage(data.toString());
    });

    ws.on('close', (code, reason) => {
      if (ws !== this.currentConnection) return;
      log.info('CDC disconnected', { code, reason: reason.toString() });
      this.cleanup();
    });

    ws.on('error', (err) => {
      log.error('CDC WebSocket error', { err });
      if (ws === this.currentConnection) this.cleanup();
    });
  }

  private receiveMessage(data: string): void {
    try {
      const parsed = JSON.parse(data);

      if (isRecord(parsed) && typeof parsed._control === 'string' && parsed._control) {
        this.receiveControlMessage({ _control: parsed._control, payload: parsed.payload });
        return;
      }

      const result = cdcMessageSchema.safeParse(parsed);

      if (!result.success) {
        this.parseErrors++;
        const activity = isRecord(parsed) && isRecord(parsed.activity) ? parsed.activity : undefined;
        const preview = { type: activity?.type, action: activity?.action };
        log.error('CDC message schema validation failed - message dropped', { errors: result.error.issues, preview });
        return;
      }

      const event = eventOf(result.data);
      this.messagesReceived++;
      this.lastMessageAt = new Date();

      log.trace('CDC message processed', { type: event.type });

      activityBus.emit(event);
    } catch (err) {
      this.parseErrors++;
      log.error('Failed to parse CDC message', { err });
    }
  }

  /** A changed generation means the books were corrected or rebuilt: the cursors clients hold no longer apply. */
  private noteGeneration(generation: unknown): void {
    if (typeof generation !== 'number' || generation === this.generation) return;
    const moved = this.generation !== null;
    this.generation = generation;
    if (!moved) return;
    log.warn('The sync books moved to another generation: clients reconnect and refetch', { generation });
    void resyncStreams();
  }

  /** A report of another release's shape is held as unreadable, and its generation still counts. */
  private receiveControlMessage(message: { _control: string; payload?: unknown }): void {
    if (message._control !== 'health') {
      log.debug('Unknown CDC control message ignored', { control: message._control });
      return;
    }

    const parsed = cdcHealthReportSchema.safeParse(message.payload);
    const health = parsed.success ? parsed.data : null;
    this.cdcHealth = { health, receivedAt: new Date() };
    // A report this process cannot read says nothing about reading: it counts as not reading.
    this.noteReading(!!health && health.status !== 'unhealthy' && health.details?.replication === 'active' && !health.details.failure);
    this.noteGeneration(isRecord(message.payload) ? message.payload.generation : undefined);
  }

  private noteReading(reading: boolean): void {
    if (reading) this.notReadingSince = null;
    else this.notReadingSince ??= Date.now();
  }

  /** True when CDC is enabled and has not read for `cdcAwayAfterMs`: clients are told live changes arrive late. */
  isCdcAway(): boolean {
    if (!appConfig.services.cdc.enabled) return false;
    return this.notReadingSince !== null && Date.now() - this.notReadingSince >= cdcAwayAfterMs;
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      log.warn('CDC WebSocket idle timeout, closing connection');
      this.currentConnection?.close(1000, 'Idle timeout');
    }, idleTimeoutMs);
  }

  private cleanup(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.currentConnection = null;
    this.cdcHealth = null;
    this.noteReading(false);
  }

  /** CDC's latest health report on the active connection. */
  getHealthReport(): ReceivedHealthReport | null {
    return this.cdcHealth;
  }

  getSnapshot(): CdcSocketSnapshot {
    return {
      cdcConnected: this.currentConnection !== null,
      lastMessageAt: this.lastMessageAt?.toISOString() ?? null,
      messagesReceived: this.messagesReceived,
      parseErrors: this.parseErrors,
    };
  }

  close(): void {
    this.cleanup();
    this.wss?.close();
    this.wss = null;
  }
}

/** The process's one CDC socket. */
export const cdcSocket = new CdcSocket();
