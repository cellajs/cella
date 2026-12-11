// review status:unreviewed

import { SpanStatusCode, trace } from '@opentelemetry/api';
import type { PgBoss, Queue } from 'pg-boss';
import { withoutFailedQuery } from 'shared/telemetry/failed-query';
import { type BackendJob, type BackendQueue, type BackendQueueHandler, getBackendJobs, getBackendQueues } from '#/lib/module';
import { baseLog } from '#/lib/pino';
import { runAsJob } from '#/lib/write-context';

function cronQueueOptions(job: BackendJob): Omit<Queue, 'name'> {
  return { policy: 'singleton', retryLimit: 0, ...(job.expireInSeconds ? { expireInSeconds: job.expireInSeconds } : {}) };
}

interface JobDeclarations {
  jobs?: readonly BackendJob[];
  queues?: readonly BackendQueue[];
}

/** Every declared queue plus the singleton queue behind each cron job. */
export function declaredQueues({
  jobs = getBackendJobs(),
  queues = getBackendQueues(),
}: JobDeclarations = {}): Array<{ name: string; options: Omit<Queue, 'name'> }> {
  const plain = queues.map(({ name, handler: _handler, work: _work, ...options }) => ({ name, options }));
  const cron = jobs.map((job) => ({ name: job.name, options: cronQueueOptions(job) }));
  return [...plain, ...cron];
}

/**
 * Throws on a duplicate name, an undeclared dead-letter target or an invalid cron, before anything is created.
 * @param preview - Evaluates one cron expression and throws when it is invalid (pg-boss's `previewSchedule`).
 */
export function validateJobDeclarations(
  preview: (cron: string) => unknown,
  { jobs = getBackendJobs(), queues = getBackendQueues() }: JobDeclarations = {},
): void {
  const declared = declaredQueues({ jobs, queues });
  const names = new Set<string>();
  for (const { name } of declared) {
    if (names.has(name)) throw new Error(`jobs: "${name}" is declared twice (a queue and a job share one namespace)`);
    names.add(name);
  }
  for (const { name, options } of declared) {
    if (options.deadLetter && !names.has(options.deadLetter)) {
      throw new Error(`jobs: queue "${name}" dead-letters to "${options.deadLetter}", which is not declared`);
    }
  }
  for (const job of jobs) {
    try {
      preview(job.cron);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`jobs: "${job.name}" has an invalid cron "${job.cron}": ${reason}`);
    }
  }
}

/**
 * Creates missing queues and updates existing ones, dead-letter targets first: pg-boss requires a target to exist.
 * Runs as the table owner: a partitioned queue creates a table, which the runtime role may not.
 */
export async function createQueues(boss: PgBoss): Promise<void> {
  const queues = declaredQueues();
  const existing = new Map((await boss.getQueues()).map((queue) => [queue.name, queue]));
  const ordered = [...queues.filter((queue) => !queue.options.deadLetter), ...queues.filter((queue) => queue.options.deadLetter)];
  for (const { name, options } of ordered) {
    const current = existing.get(name);
    if (!current) {
      await boss.createQueue(name, options);
      baseLog.info(`jobs: created queue ${name}`, { policy: options.policy ?? 'standard' });
      continue;
    }
    if (current.partition !== (options.partition ?? false) || current.policy !== (options.policy ?? 'standard')) {
      throw new Error(`jobs: queue "${name}" cannot change policy or partitioning after creation; delete it first`);
    }
    const { partition: _partition, policy: _policy, ...updatable } = options;
    await boss.updateQueue(name, { ...updatable, deadLetter: options.deadLetter ?? null });
  }
}

/** Upserts a schedule per cron job and removes the others: a renamed job never keeps firing under its old name. */
export async function scheduleJobs(boss: PgBoss): Promise<void> {
  const jobs = getBackendJobs();
  const declared = new Set(jobs.map((job) => job.name));
  for (const job of jobs) await boss.schedule(job.name, job.cron, null, { tz: 'UTC', missed: 'once' });
  for (const schedule of await boss.getSchedules()) {
    if (declared.has(schedule.name)) continue;
    await boss.unschedule(schedule.name, schedule.key);
    baseLog.warn(`jobs: removed schedule for undeclared job ${schedule.name}`);
  }
}

const jobTracer = trace.getTracer('app-jobs');

/** Runs a job's work in a root span that records a failure the way a request answered 500 does. */
const inJobSpan = <T>(name: string, work: () => Promise<T>): Promise<T> =>
  jobTracer.startActiveSpan(`job ${name}`, { root: true }, async (span) => {
    try {
      return await work();
    } catch (error) {
      const traced = withoutFailedQuery(error);
      span.recordException(traced instanceof Error ? traced : String(traced));
      span.setStatus({ code: SpanStatusCode.ERROR, ...(traced instanceof Error && { message: traced.message }) });
      throw error;
    } finally {
      span.end();
    }
  });

/** Registers a worker for every cron job and every queue with a handler; failures are logged and fail the job. */
export async function workDeclared(boss: PgBoss): Promise<void> {
  for (const job of getBackendJobs()) {
    await boss.work(job.name, () =>
      inJobSpan(job.name, async () => {
        const startedAt = Date.now();
        try {
          await runAsJob(job.name, () => job.run());
          baseLog.info(`jobs: ${job.name} completed`, { ms: Date.now() - startedAt });
        } catch (error) {
          baseLog.error(`jobs: ${job.name} failed`, { err: error, ms: Date.now() - startedAt });
          throw error;
        }
      }),
    );
  }
  for (const queue of getBackendQueues()) {
    if (queue.handler) await boss.work(queue.name, queue.work ?? {}, workHandler(queue.name, queue.handler));
  }
}

const workHandler =
  (name: string, handler: BackendQueueHandler): BackendQueueHandler =>
  (jobs) =>
    inJobSpan(name, async () => {
      try {
        return await runAsJob(name, () => handler(jobs));
      } catch (error) {
        baseLog.error(`jobs: ${name} handler failed`, { err: error, jobs: jobs.map((job) => job.id) });
        throw error;
      }
    });
