// review:reviewed by:flipvanhaaren (2026-12-13, 16b1e6d3)

import { performance } from 'node:perf_hooks';
import { insertSeedRows, type Vu } from '@cellajs/cli/bench';
import { nanoid } from 'nanoid';
import pg from 'pg';
import { uuidv7 } from 'uuidv7';
import { benchCookie } from '../bench-user';
import { dbUrl } from '../config';
import { benchOrgId, benchOrgPath, totalUsers, userId } from '../seeds/ids';
import { loadtestOrgMembership } from '../seeds/organization.bench';
import { createSyncClient, syncCounters, syncHistograms } from './client';
import type { BenchProduct } from './product';

export const revocationCounters = [
  ...syncCounters,
  'bench.rows_written',
  'sync.frames_after_revoke',
  'sync.reads_after_revoke',
  'sync.bystander_frames',
  'sync.revoke_unheard',
] as const;
export const revocationHistograms = [...syncHistograms, 'sync.revoke_signal_ms'] as const;
type RevocationVu = Vu<(typeof revocationCounters)[number], (typeof revocationHistograms)[number]>;

/** The last bench users, which load scenarios reach only with more than a thousand VUs. */
const targetUser = totalUsers - 1;
const bystanderUser = totalUsers - 2;
const revokerUser = totalUsers - 3;
const writerUser = totalUsers - 4;

/** The writer edits this often, before and after the removal. */
const editEveryMs = 100;
const beforeMs = 1_000;
const afterMs = 3_000;

/** Restores the target's seeded membership: later scenarios sign in as the target too. */
async function restoreMembership(): Promise<void> {
  const pool = new pg.Pool({ connectionString: dbUrl, max: 1 });
  try {
    await pool.query('DELETE FROM memberships WHERE user_id = $1 AND organization_id = $2', [userId(targetUser), benchOrgId]);
    const row = { ...loadtestOrgMembership(targetUser), createdAt: new Date().toISOString() };
    await insertSeedRows(pool, 'memberships', [row]);
  } finally {
    await pool.end();
  }
}

/**
 * After the target's removal, a frame it hears that identifies a row past the frontier, or a read that succeeds for it, is a leak.
 * The target also replays the bystander's last range fetch, which must be rejected even when the range response cache
 * holds its response.
 */
export async function runRevocation(vu: RevocationVu, product: BenchProduct): Promise<void> {
  let removedAt: number | null = null;
  let frontier: number | null = null;
  let signalAt: number | null = null;

  const target = createSyncClient({
    client: vu.client(),
    cookie: benchCookie(targetUser),
    product,
    mode: 'off',
    metrics: vu,
    onChange(change) {
      if (frontier === null) return;
      const last = frontier;
      if (change.rows.some((row) => row.seq !== null && row.seq > last) || (change.overflow?.untilSeq ?? 0) > last)
        vu.counter('sync.frames_after_revoke');
    },
    onSignal(signal, at) {
      if (removedAt !== null && signalAt === null && signal.type === 'membership.changed' && signal.organizationId === benchOrgId) signalAt = at;
    },
  });
  const bystander = createSyncClient({
    client: vu.client(),
    cookie: benchCookie(bystanderUser),
    product,
    mode: 'immediate',
    metrics: vu,
    onChange() {
      if (frontier !== null) vu.counter('sync.bystander_frames');
    },
  });
  // The revoker only asks catchup for the frontier.
  const revoker = createSyncClient({ client: vu.client(), cookie: benchCookie(revokerUser), product, mode: 'off', metrics: vu });
  await Promise.all([target.connect(), bystander.connect()]);

  const stop = new AbortController();
  const writer = (async () => {
    const { http } = vu.client();
    const sourceId = uuidv7();
    for (let i = 0; !stop.signal.aborted; i++) {
      const edit = product.edit(i % product.total, `bench-revocation-${nanoid(8)}`, { sourceId, intentMs: Date.now() });
      const res = await http.patch(edit.path, {
        json: edit.json,
        headers: { cookie: benchCookie(writerUser) },
        name: `PATCH ${product.listPath('')}/:id`,
      });
      if (res.status === 200) vu.counter('bench.rows_written');
      await vu.think(editEveryMs).catch(() => {});
    }
  })();

  try {
    await vu.think(vu.short ? 200 : beforeMs);
    const calledAt = performance.now();
    const res = await vu.client().http.post(`${benchOrgPath}/members:batch-delete?channelId=${benchOrgId}&channelType=organization`, {
      json: { ids: [userId(targetUser)] },
      headers: { cookie: benchCookie(revokerUser) },
      name: 'POST /members:batch-delete',
    });
    if (!res.ok) throw new Error(`removing the target returned ${res.status}`);
    removedAt = calledAt;
    const probe = vu.client().http;
    const replay = () => {
      const url = bystander.lastRangeUrl;
      if (!url) return null;
      return probe.get(url, { headers: { cookie: benchCookie(targetUser) }, name: `GET ${product.listPath('')} (revoked, replay)` });
    };
    const result = await revoker.catchup();
    if (result.frontier === null) throw new Error(`the revoker's catchup returned ${result.status}`);
    frontier = result.frontier;

    await vu.think(vu.short ? 500 : afterMs);
    const read = await probe.get(`${product.listPath(benchOrgPath)}?afterSeq=0&untilSeq=${frontier}&maxPageSize=1`, {
      headers: { cookie: benchCookie(targetUser) },
      name: `GET ${product.listPath('')} (revoked)`,
    });
    if (read.ok) vu.counter('sync.reads_after_revoke');
    if ((await target.catchup()).status === 'ok') vu.counter('sync.reads_after_revoke');
    if (signalAt === null) vu.counter('sync.revoke_unheard');
    else vu.histogram('sync.revoke_signal_ms', signalAt - calledAt);

    if ((await replay())?.ok) vu.counter('sync.reads_after_revoke');
  } finally {
    stop.abort();
    await writer;
    await Promise.all([target, bystander, revoker].map((client) => client.disconnect()));
    await restoreMembership();
  }
}
