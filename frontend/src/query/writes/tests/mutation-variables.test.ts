// review:unreviewed

import { dehydrate, hydrate, MutationObserver, onlineManager, QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '~/lib/api';
import type { DehydratedMutation } from '~/query/types';

const { rowIdsOf, registerVariablesVersion, upgradePersistedMutation, withVariablesVersion } = await import('../mutation-variables');

describe('reading queued variables', () => {
  it('reads the ids a create, an update and a delete touch', () => {
    expect(rowIdsOf({ organizationId: 'o', data: [{ id: 'a' }, { id: 'b' }] })).toEqual(['a', 'b']);
    expect(rowIdsOf({ organizationId: 'o', id: 'a', ops: {} })).toEqual(['a']);
    expect(rowIdsOf({ organizationId: 'o', rows: [{ id: 'a' }, { id: 'b' }] })).toEqual(['a', 'b']);
    expect(rowIdsOf({ organizationId: 'o', attachments: [{ id: 'a' }] })).toEqual([]);
    expect(rowIdsOf(undefined)).toEqual([]);
  });
});

describe('a queue restored by a newer release', () => {
  const deleteKey = ['thing', 'delete'] as const;
  const sent: unknown[] = [];

  /** A client of the bundle that reads `rows`: version 2 of the delete's variables. */
  const currentClient = () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false, networkMode: 'offlineFirst' } } });
    client.setMutationDefaults(deleteKey, {
      mutationFn: async (variables: { rows: { id: string }[] }) => {
        sent.push(variables.rows.map((row) => row.id));
        return null;
      },
    });
    return client;
  };

  /** Queues a mutation offline and returns it as a store holds it, stamped with `version` if given. */
  const storedMutationOf = async (mutationKey: readonly unknown[], variables: unknown, version?: number): Promise<DehydratedMutation> => {
    const issuer = new QueryClient({ defaultOptions: { mutations: { retry: 1, retryDelay: 0, networkMode: 'offlineFirst' } } });
    const observer = new MutationObserver(issuer, {
      mutationKey,
      mutationFn: async (_variables: unknown) => {
        throw new NetworkError('Failed to fetch');
      },
    });
    observer.mutate(variables).catch(() => {});
    await vi.waitFor(() => expect(issuer.getMutationCache().getAll()[0]?.state.isPaused).toBe(true));
    // A store keeps a structured clone: no function and no live object survives it.
    const [mutation] = structuredClone(dehydrate(issuer, { shouldDehydrateMutation: ({ state }) => state.isPaused })).mutations;
    return version === undefined ? mutation : { ...mutation, meta: { ...mutation.meta, variablesVersion: version } };
  };

  /** What the persister writes for the paused mutations of a client. */
  const persistedBy = (client: QueryClient): DehydratedMutation[] =>
    structuredClone(dehydrate(client, { shouldDehydrateMutation: ({ state }) => state.isPaused })).mutations.map(withVariablesVersion);

  beforeEach(() => {
    onlineManager.setOnline(false);
    sent.length = 0;
    registerVariablesVersion(deleteKey, 2, (variables) => {
      if (typeof variables !== 'object' || variables === null || !('things' in variables)) return null;
      const { things, ...rest } = variables;
      return { ...rest, rows: things };
    });
  });

  afterEach(() => onlineManager.setOnline(true));

  it('rewrites a delete an older bundle queued into the shape this one reads, and replays it', async () => {
    // The older bundle knew no versions: its entry carries no stamp.
    const stored = await storedMutationOf(deleteKey, { organizationId: 'o', things: [{ id: 'a' }, { id: 'b' }] });

    const upgraded = upgradePersistedMutation(stored);
    expect(upgraded?.state.variables).toEqual({ organizationId: 'o', rows: [{ id: 'a' }, { id: 'b' }] });
    expect(upgraded?.meta).toEqual({ variablesVersion: 2 });

    const client = currentClient();
    hydrate(client, { queries: [], mutations: upgraded ? [upgraded] : [] });
    onlineManager.setOnline(true);
    await client.resumePausedMutations();

    expect(sent).toEqual([['a', 'b']]);
  });

  it('leaves a mutation stored at the current version as it is, also through a second reload', async () => {
    const [stored] = [withVariablesVersion(await storedMutationOf(deleteKey, { organizationId: 'o', rows: [{ id: 'a' }] }))];
    expect(stored.meta).toEqual({ variablesVersion: 2 });

    const first = upgradePersistedMutation(stored);
    expect(first?.state.variables).toEqual({ organizationId: 'o', rows: [{ id: 'a' }] });

    const client = currentClient();
    hydrate(client, { queries: [], mutations: first ? [first] : [] });
    const [again] = persistedBy(client);
    expect(again.meta).toEqual({ variablesVersion: 2 });
    expect(upgradePersistedMutation(again)?.state.variables).toEqual({ organizationId: 'o', rows: [{ id: 'a' }] });
  });

  it('hands back nothing to replay for a mutation this release cannot read', async () => {
    const unknownShape = await storedMutationOf(deleteKey, { organizationId: 'o', unknownShape: true });
    // A newer release stored this one: after a rollback nothing here reads its shape.
    const ahead = await storedMutationOf(deleteKey, { organizationId: 'o', newerShape: [{ id: 'a' }] }, 3);

    expect([unknownShape, ahead].map((mutation) => upgradePersistedMutation(mutation))).toEqual([null, null]);
  });

  it('drops the one mutation whose upgrade throws, and goes on with the rest of the queue', async () => {
    const brokenKey = ['broken', 'delete'] as const;
    registerVariablesVersion(brokenKey, 2, (variables) => ({ rows: (variables as { things: unknown[] }).things.slice() }));
    const broken = await storedMutationOf(brokenKey, { organizationId: 'o' });
    const healthy = await storedMutationOf(deleteKey, { organizationId: 'o', things: [{ id: 'a' }] });

    const restored = [broken, healthy].flatMap((mutation) => upgradePersistedMutation(mutation) ?? []);

    expect(restored.map(({ state }) => state.variables)).toEqual([{ organizationId: 'o', rows: [{ id: 'a' }] }]);
  });

  it('leaves a mutation whose key declares no version as it is, with the stamp it had', async () => {
    const unversioned = await storedMutationOf(['thing', 'update'], { id: 'a', ops: { name: 'N' } });
    const restored = upgradePersistedMutation(unversioned);
    expect(restored?.state.variables).toEqual({ id: 'a', ops: { name: 'N' } });
    expect(restored?.meta).toEqual({ variablesVersion: 1 });

    // A key whose module is not loaded yet looks the same: the stamp its own bundle wrote is kept, never lowered.
    const ofLateModule = await storedMutationOf(['later', 'delete'], { rows: [{ id: 'a' }] }, 2);
    expect(upgradePersistedMutation(ofLateModule)?.meta).toEqual({ variablesVersion: 2 });
  });

  it('upgrades at the next restore a mutation whose version was registered after this one', async () => {
    // The module that owns this key loads after the queue is restored: no version is known yet.
    const lateKey = ['late', 'delete'] as const;
    const stored = await storedMutationOf(lateKey, { organizationId: 'o', things: [{ id: 'a' }] });
    const first = upgradePersistedMutation(stored);
    expect(first?.state.variables).toEqual({ organizationId: 'o', things: [{ id: 'a' }] });

    const client = new QueryClient({ defaultOptions: { mutations: { retry: false, networkMode: 'offlineFirst' } } });
    hydrate(client, { queries: [], mutations: first ? [first] : [] });
    registerVariablesVersion(lateKey, 2, (variables) => {
      const { things, ...rest } = variables as { things: unknown[] };
      return { ...rest, rows: things };
    });

    // The next write must not call the old shape current.
    const [written] = persistedBy(client);
    expect(written.meta).toEqual({ variablesVersion: 1 });
    expect(upgradePersistedMutation(written)?.state.variables).toEqual({ organizationId: 'o', rows: [{ id: 'a' }] });
  });
});
