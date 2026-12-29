// review:unreviewed

import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { z } from '@hono/zod-openapi';
import { appConfig } from 'shared';
import { healthStatusSchema } from 'shared/health-status';
import { isRecord } from 'shared/utils/as-record';
import { type WebSocket, WebSocketServer } from 'ws';
import { baseDb } from '#/db/db';
import { serviceSecret } from '#/env';
import { type ActivityEvent, activityBus, messageRowSchema } from '#/lib/activity-bus';
import { cdcReportStaleMs } from '#/lib/health-grades';
import { activitySchema } from '#/modules/activities/activities-schema';
import { findOrganizationIdsRebuiltAfter } from '#/modules/entities/entities-queries';
import { closeOrganizationStreams } from '#/modules/entities/helpers/session-streams';
import { productEntityTypeSchema } from '#/schemas/common-schemas';
import { log } from '#/utils/logger';
import { safeEqual } from '#/utils/safe-equal';

/** A CDC message: product rows with equal channel ids, or the whole row of a change that is no product. */
const cdcMessageSchema = z.union([
  z.object({
    activity: activitySchema.pick({ type: true, action: true }).extend({ entityType: productEntityTypeSchema, organizationId: z.string() }),
    // The channel id columns the rows share, by column; a column the table lacks is absent.
    ancestorIds: z.record(z.string(), z.string().nullable()),
    rows: z.array(messageRowSchema).min(1),
  }),
  z.object({
    activity: activitySchema,
    rowData: z.record(z.string(), z.unknown()),
    requestId: z.string().optional(),
  }),
]);

/** A message as CDC builds it, before the parse. */
export type CdcMessageInput = z.input<typeof cdcMessageSchema>;

/** Returns the rejection reason for `x-cdc-secret`, or undefined when it matches `CDC_SECRET`. */
export function cdcSecretRejection(presented: string | string[] | undefined): string | undefined {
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
  status: healthStatusSchema,
  /** Stable identifiers of why CDC is not healthy; empty when healthy. */
  reasons: z.array(z.string()),
  /** Diagnosis for a person; `failure` is the failure CDC reads again from. */
  details: z.looseObject({ replication: z.string().optional(), failure: z.record(z.string(), z.unknown()).nullable().optional() }).optional(),
  /** Number of CDC's last rebuild of sync counters; the counter row of each rebuilt organization holds the number of its own. */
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
  private cdcHealth: ReceivedHealthReport | null = null;
  /** The last rebuild number whose streams this process ended; null before the first report, which is the baseline. */
  private generation: number | null = null;
  /** True while the streams of a higher number end: a report meanwhile is left to the next one. */
  private endingStreams = false;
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
        const activity = isRecord(parsed) && isRecord(parsed.activity) ? parsed.activity : undefined;
        const preview = { type: activity?.type, action: activity?.action };
        log.error('CDC message schema validation failed - message dropped', { errors: result.error.issues, preview });
        return;
      }

      const event = eventOf(result.data);

      log.trace('CDC message processed', { type: event.type });

      activityBus.emit(event);
    } catch (err) {
      log.error('Failed to parse CDC message', { err });
    }
  }

  /**
   * A higher number means CDC rebuilt sync counters: client cursors in the rebuilt organizations no longer apply, and their streams end.
   * The number is held once they ended: after a failed read the next report tries again.
   */
  private async noteGeneration(generation: unknown): Promise<void> {
    if (typeof generation !== 'number' || this.endingStreams) return;
    const held = this.generation;
    if (held === null || generation <= held) {
      this.generation = generation;
      return;
    }
    this.endingStreams = true;
    try {
      const organizationIds = await findOrganizationIdsRebuiltAfter({ var: { db: baseDb } }, held);
      log.warn('Sync counters were rebuilt: the clients of their organizations reconnect and refetch', {
        generation,
        organizationCount: organizationIds.length,
      });
      await closeOrganizationStreams(organizationIds, 'resync');
      this.generation = generation;
    } catch (error) {
      log.warn('Could not end the streams of rebuilt organizations: the next health report tries again', { err: error, generation });
    } finally {
      this.endingStreams = false;
    }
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
    void this.noteGeneration(isRecord(message.payload) ? message.payload.generation : undefined);
  }

  private noteReading(reading: boolean): void {
    if (reading) this.notReadingSince = null;
    else this.notReadingSince ??= Date.now();
  }

  /** True when CDC is enabled and unreachable for `cdcAwayAfterMs`: clients are notified that live changes arrive late. */
  isCdcAway(): boolean {
    if (!appConfig.services.cdc.enabled) return false;
    return this.notReadingSince !== null && Date.now() - this.notReadingSince >= cdcAwayAfterMs;
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      log.warn('CDC WebSocket idle timeout, closing connection');
      this.currentConnection?.close(1000, 'Idle timeout');
    }, cdcReportStaleMs);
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

  /** Whether CDC holds its socket to this process. */
  isConnected(): boolean {
    return this.currentConnection !== null;
  }

  close(): void {
    this.cleanup();
    this.wss?.close();
    this.wss = null;
  }
}

function eventOf(message: z.infer<typeof cdcMessageSchema>): ActivityEvent {
  if ('rows' in message) {
    const { activity, ancestorIds } = message;
    const rows = message.rows.map((row) => ({ ...row, rowData: { ...ancestorIds, ...row.rowData, organizationId: activity.organizationId } }));
    return { ...activity, rows, rowData: null };
  }
  const { rowData, requestId } = message;
  return { ...message.activity, rowData, rows: null, requestId };
}

/** The process's one CDC socket. */
export const cdcSocket = new CdcSocket();
