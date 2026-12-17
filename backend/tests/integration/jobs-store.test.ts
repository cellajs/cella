// review:unreviewed

import { PgBoss } from 'pg-boss';
import { testDatabaseUrl, testRuntimeDatabaseUrl } from 'shared/testing/test-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { scheduleJobs } from '#/lib/jobs';
import { gradeJobs, readJobsHealth } from '#/lib/jobs-health';
import { getBackendJobs } from '#/lib/module';
import { jobsOptions, jobsSchema } from '#/lib/pg-boss';
import { installJobsSchema } from '../../scripts/db/install-jobs-schema';

const testQueue = 'jobs-store-test';

async function waitFor(holds: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** As in production: the owner installs the store and its queues, and `runtime_role` uses them through its privileges alone. */
describe('job store as runtime_role', () => {
  let boss: PgBoss;
  let owner: PgBoss;

  beforeAll(async () => {
    await installJobsSchema();
    owner = new PgBoss(jobsOptions('producer', { connectionString: testDatabaseUrl }));
    owner.on('error', () => {});
    await owner.start();
    boss = new PgBoss(jobsOptions('supervisor', { connectionString: testRuntimeDatabaseUrl }));
    boss.on('error', () => {});
    await boss.start();
    // A queue left behind by an aborted run keeps its policy (createQueue never alters one), so start clean.
    if (await owner.getQueue(testQueue)) await owner.deleteQueue(testQueue);
  });

  afterAll(async () => {
    await owner.deleteAllJobs();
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
    // `stately` keeps one job per state and key.
    await owner.createQueue(testQueue, { policy: 'stately', retryLimit: 0 });
    const id = await boss.send(testQueue, { hello: 'world' }, { singletonKey: 'once' });
    expect(id).not.toBeNull();
    // A second send under the same key collapses into the job still waiting.
    expect(await boss.send(testQueue, { hello: 'again' }, { singletonKey: 'once' })).toBeNull();
    const seen: unknown[] = [];
    const workerId = await boss.work<{ hello: string }>(testQueue, { pollingIntervalSeconds: 0.5 }, async (jobs) => {
      seen.push(...jobs.map((job) => job.data));
    });
    await waitFor(() => seen.length === 1);
    expect(seen).toEqual([{ hello: 'world' }]);
    await boss.offWork(testQueue, { id: workerId, wait: true });
    const [job] = await boss.findJobs(testQueue, { id: id as string });
    expect(job?.state).toBe('completed');
    await owner.deleteQueue(testQueue);
  });

  it('degrades health while the last run of a cron job failed, and no longer once a run completes', async () => {
    await owner.createQueue(testQueue, { retryLimit: 0 });
    const reasonAfter = async (run: () => Promise<void>, state: string) => {
      const id = await boss.send(testQueue, {});
      const workerId = await boss.work(testQueue, { pollingIntervalSeconds: 0.5 }, run);
      await expect.poll(async () => (await boss.findJobs(testQueue, { id: id as string }))[0]?.state, { timeout: 10_000 }).toBe(state);
      await boss.offWork(testQueue, { id: workerId, wait: true });
      const snapshot = await readJobsHealth();
      return gradeJobs({ ...snapshot, queues: snapshot.queues.filter((queue) => queue.name === testQueue) }, [testQueue]).reason ?? '';
    };

    expect(await reasonAfter(() => Promise.reject(new Error('a nightly run that fails')), 'failed')).toContain('cron_job_failed');
    expect(await reasonAfter(() => Promise.resolve(), 'completed')).not.toContain('cron_job_failed');
    await owner.deleteQueue(testQueue);
  });

  it('supervises the store as `runtime_role`', async () => {
    await expect(boss.supervise()).resolves.toBeUndefined();
  });

  it('reports the store in health', async () => {
    const snapshot = await readJobsHealth();
    expect(snapshot.installed).toBe(true);
    expect(snapshot.schema).toBe(jobsSchema);
    expect(snapshot.queues.map((queue) => queue.name)).toEqual(expect.arrayContaining(getBackendJobs().map((job) => job.name)));
    const component = gradeJobs(
      snapshot,
      getBackendJobs().map((job) => job.name),
    );
    expect(['healthy', 'degraded']).toContain(component.status);
    expect(component.details).toHaveProperty('queues');
  });
});
