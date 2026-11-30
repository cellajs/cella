import { sql } from 'drizzle-orm';
import type { Context } from 'hono';
import type { EntityType, ResourceType } from 'shared';
import { securityEventPrefix } from 'shared/utils/worker-env';
import type { Env } from '#/core/context';
import { baseDb } from '#/db/db';
import { onBackendModuleRegister } from '#/lib/module';
import { currentWriteContext } from '#/lib/write-context';
import type { ActivityOutcome } from '#/modules/activities/activities-db';
import type { ActivityDetails, SecurityEventMessage } from '#/modules/activities/activity-messages';
import type { SecurityEventDeclaration, SecurityEventType } from '#/modules/activities/security-event-types';
import { getIp } from '#/utils/get-ip';
import { hashSubnet } from '#/utils/hash-pii';
import { toSubnet } from '#/utils/ip-subnet';
import { getIsoDate } from '#/utils/iso-date';
import { log } from '#/utils/logger';

/** Declared security event types, filled through `onBackendModuleRegister`, which replays earlier modules. */
const declared = new Map<string, SecurityEventDeclaration>();

onBackendModuleRegister((module) => {
  for (const declaration of module.securityEvents ?? []) {
    if (declared.has(declaration.type))
      log.error('Security event type declared twice; the later declaration wins', { type: declaration.type, module: module.name });
    declared.set(declaration.type, declaration);
  }
});

interface SecurityEventFacts {
  outcome: ActivityOutcome;
  /** The actor where the request proves none yet: a sign-in's user, a sign-out's. Else the request's or none. */
  actorId?: string;
  subject?: { entityType: EntityType; id: string } | { resourceType: ResourceType; id: string };
  tenantId?: string | null;
  organizationId?: string | null;
  /** Only the keys the type's declaration names are kept; an undefined value is left out. */
  details?: Record<string, string | number | boolean | null | undefined>;
}

/**
 * Records a security event as an activity of its own, once its outcome is known: a non-transactional message on the
 * pool, flushed to the WAL, which the CDC worker turns into a row. It outlives the rollback of the request it is
 * about. Outside a request and a job the event records `source: 'none'` and no context. Never throws: an undeclared
 * type and a failed emit are logged and dropped, since the act it reports stands.
 */
export async function recordSecurityEvent(type: SecurityEventType, facts: SecurityEventFacts): Promise<void> {
  const declaration = declared.get(type);
  if (!declaration) {
    log.error('Security event refused: no module declared this type', { type });
    return;
  }
  try {
    const { outcome, actorId, subject, tenantId = null, organizationId = null } = facts;
    const details: ActivityDetails = {};
    for (const key of declaration.details ?? []) {
      const value = facts.details?.[key];
      if (value !== undefined) details[key] = value;
    }
    const context = (await currentWriteContext(actorId)) ?? {
      source: 'none' as const,
      actorId: actorId ?? null,
      proofType: null,
      proofId: null,
      requestId: null,
      traceId: null,
      context: null,
    };
    const message: SecurityEventMessage = {
      ...context,
      type,
      category: declaration.category,
      outcome,
      at: getIsoDate(),
      entityType: subject && 'entityType' in subject ? subject.entityType : null,
      resourceType: subject && 'resourceType' in subject ? subject.resourceType : null,
      subjectId: subject?.id ?? null,
      tenantId,
      organizationId,
      details: Object.keys(details).length ? details : null,
    };
    await baseDb.execute(sql`SELECT pg_logical_emit_message(false, ${securityEventPrefix}, ${JSON.stringify(message)}, true)`);
  } catch (err) {
    log.error('Security event not recorded', { type, err });
  }
}

const denialWindowMs = 60 * 60 * 1000;
const maxDenialKeys = 10_000;

/** When each denial key recorded in this process may record again, in insertion order: the oldest goes first on overflow. */
const recordedDenials = new Map<string, number>();

/**
 * Records a 403 as `authz.denied`, the first per actor (the subnet without one), operation and error type per hour in
 * this process; a later refusal in the window has its log line alone. The key names no path, whose ids would make
 * each refusal a key of its own.
 */
export function recordDenial(ctx: Context<Env>, errorType: string): void {
  const { actor, operationId } = ctx.var;
  const ip = getIp(ctx);
  const subnet = ip ? toSubnet(ip) : null;
  const key = `${actor?.id ?? (subnet ? hashSubnet(subnet) : '')}:${operationId ?? ''}:${errorType}`;

  const now = Date.now();
  if ((recordedDenials.get(key) ?? 0) > now) return;
  // Deleted first, so the key moves to the end of the insertion order.
  recordedDenials.delete(key);
  if (recordedDenials.size >= maxDenialKeys) {
    const oldest = recordedDenials.keys().next();
    if (!oldest.done) recordedDenials.delete(oldest.value);
  }
  recordedDenials.set(key, now + denialWindowMs);

  void recordSecurityEvent('authz.denied', { outcome: 'denied', details: { operationId: operationId ?? null, type: errorType } });
}
