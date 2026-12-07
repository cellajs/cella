import pg from 'pg';
import { PgBoss } from 'pg-boss';
import { testDatabaseUrl, testRuntimeDatabaseUrl } from 'shared/testing/test-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scheduleJobs } from '#/lib/jobs';
import { mapJobsComponent, readJobsHealth } from '#/lib/jobs-health';
import { getBackendJobs } from '#/lib/module';
import { jobsOptions, jobsSchema } from '#/lib/pg-boss';
import { installJobsSchema } from '../../scripts/db/install-jobs-schema';

const TEST_QUEUE = 'jobs-store-test';

async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * The store as production runs it: installed, granted and given its queues by the owner (the migrate
 * companion, here the test superuser), then enqueued, worked, scheduled and supervised by `runtime_role`
 * through the grants alone. Uses the test schema, never the development store.
 */
describe('job store as runtime_role', () => {
  let boss: PgBoss;
  let owner: PgBoss;
  let runtime: pg.Pool;

  beforeAll(async () => {
    await installJobsSchema();
    owner = new PgBoss(jobsOptions('producer', { connectionString: testDatabaseUrl }));
    owner.on('error', () => {});
    await owner.start();
    boss = new PgBoss(jobsOptions('maintainer', { connectionString: testRuntimeDatabaseUrl }));
    boss.on('error', () => {});
    await boss.start();
    runtime = new pg.Pool({ connectionString: testRuntimeDatabaseUrl, max: 1 });
    // A queue left behind by an aborted run keeps its policy (createQueue never alters one), so start clean.
    if (await owner.getQueue(TEST_QUEUE)) await owner.deleteQueue(TEST_QUEUE);
  });

  afterAll(async () => {
    await owner.deleteAllJobs();
    await runtime.end();
    await boss.stop({ graceful: true, timeout: 3_000 });
    await owner.stop({ graceful: true, timeout: 3_000 });
  });

  it('installs into the test schema with every declared job queue', async () => {
    expect(jobsSchema).toBe('pgboss_test');
    const queues = await boss.getQueues();
    for (const job of getBackendJobs()) {
      expect(queues.find((queue) => queue.name === job.name)?.policy).toBe('singleton');
    }
  });

  it('schedules every cron job', async () => {
    await scheduleJobs(boss);
    const scheduled = (await boss.getSchedules()).map((schedule) => schedule.name).sort();
    expect(scheduled).toEqual(
      getBackendJobs()
        .map((job) => job.name)
        .sort(),
    );
  });

  it('enqueues, works and completes a job', async () => {
    // `stately` keeps one job per state and key, so an identical send while one waits collapses into it.
    await owner.createQueue(TEST_QUEUE, { policy: 'stately', retryLimit: 0 });
    const id = await boss.send(TEST_QUEUE, { hello: 'world' }, { singletonKey: 'once' });
    expect(id).not.toBeNull();
    // A second send under the same key collapses into the job still waiting.
    expect(await boss.send(TEST_QUEUE, { hello: 'again' }, { singletonKey: 'once' })).toBeNull();
    const seen: unknown[] = [];
    const workerId = await boss.work<{ hello: string }>(TEST_QUEUE, { pollingIntervalSeconds: 0.5 }, async (jobs) => {
      seen.push(...jobs.map((job) => job.data));
    });
    await waitFor(() => seen.length === 1);
    expect(seen).toEqual([{ hello: 'world' }]);
    await boss.offWork(TEST_QUEUE, { id: workerId, wait: true });
    const [job] = await boss.findJobs(TEST_QUEUE, { id: id as string });
    expect(job?.state).toBe('completed');
    await owner.deleteQueue(TEST_QUEUE);
  });

  // The installer runs every pending bam command as the owner, a pg-boss upgrade formats queue.table_name into owner
  // DDL, and job_table_run executes its argument: injected runtime SQL reaches none of them.
  it.each([
    `INSERT INTO ${jobsSchema}.bam (name, version, table_name, command) VALUES ('probe', 1, 'job_common', 'SELECT 1')`,
    `UPDATE ${jobsSchema}.queue SET table_name = 'job_common' WHERE false`,
    `SELECT ${jobsSchema}.job_table_run('SELECT 1')`,
    `TRUNCATE ${jobsSchema}.job_common`,
  ])('refuses the runtime role %s', async (statement) => {
    await expect(runtime.query(statement)).rejects.toMatchObject({ code: '42501' });
  });

  it('supervises the store as the runtime role', async () => {
    await expect(boss.supervise()).resolves.toBeUndefined();
  });

  it('reports the store in health', async () => {
    const snapshot = await readJobsHealth();
    expect(snapshot.installed).toBe(true);
    expect(snapshot.schema).toBe(jobsSchema);
    expect(snapshot.queues.map((queue) => queue.name)).toEqual(expect.arrayContaining(getBackendJobs().map((job) => job.name)));
    const component = mapJobsComponent(snapshot, true);
    expect(['healthy', 'degraded']).toContain(component.status);
    expect(component.details).toHaveProperty('queues');
  });
});
