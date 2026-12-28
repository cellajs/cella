// review:unreviewed

import { dehydrate, hydrate, MutationObserver, onlineManager, QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '~/lib/api';
import type { DehydratedMutation } from '~/query/types';

const { rowIdsOf, registerVariablesUpgrade, upgradePersistedMutation } = await import('../mutation-variables');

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

  /** A client of the bundle that reads `rows`, where an older one queued `things`. */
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

  /** Queues a mutation offline and returns it as a store holds it. */
  const storedMutationOf = async (mutationKey: readonly unknown[], variables: unknown): Promise<DehydratedMutation> => {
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
    return structuredClone(dehydrate(issuer, { shouldDehydrateMutation: ({ state }) => state.isPaused })).mutations[0];
  };

  beforeEach(() => {
    onlineManager.setOnline(false);
    sent.length = 0;
    registerVariablesUpgrade(deleteKey, (variables) => {
      if (typeof variables !== 'object' || variables === null) return null;
      if ('rows' in variables) return variables;
      if (!('things' in variables)) return null;
      const { things, ...rest } = variables;
      return { ...rest, rows: things };
    });
  });

  afterEach(() => onlineManager.setOnline(true));

  it('rewrites a delete an older bundle queued into the shape this one reads, and replays it', async () => {
    const stored = await storedMutationOf(deleteKey, { organizationId: 'o', things: [{ id: 'a' }, { id: 'b' }] });

    const upgraded = upgradePersistedMutation(stored);
    expect(upgraded?.state.variables).toEqual({ organizationId: 'o', rows: [{ id: 'a' }, { id: 'b' }] });

    const client = currentClient();
    hydrate(client, { queries: [], mutations: upgraded ? [upgraded] : [] });
    onlineManager.setOnline(true);
    await client.resumePausedMutations();

    expect(sent).toEqual([['a', 'b']]);
  });

  it('leaves a mutation in the current shape as it is, also through a second reload', async () => {
    const variables = { organizationId: 'o', rows: [{ id: 'a' }] };
    const first = upgradePersistedMutation(await storedMutationOf(deleteKey, variables));
    expect(first?.state.variables).toEqual(variables);

    const client = currentClient();
    hydrate(client, { queries: [], mutations: first ? [first] : [] });
    const [again] = dehydrate(client, { shouldDehydrateMutation: ({ state }) => state.isPaused }).mutations;
    expect(upgradePersistedMutation(again)?.state.variables).toEqual(variables);
  });

  it('sends the edit times of an update as milliseconds, and no stx with any other write, when an older bundle queued clock strings', async () => {
    const stx = { mutationId: 'm-1', sourceId: 'tab-1', fieldTimestamps: { name: '1710500000123:0001:abcde' } };
    const upgraded = async (mutationKey: readonly unknown[], variables: object) =>
      upgradePersistedMutation(await storedMutationOf(mutationKey, { ...variables, stx }))?.state.variables;

    const update = { organizationId: 'o', id: 'a', ops: { name: 'N' } };
    expect(await upgraded(['thing', 'update'], update)).toEqual({ ...update, stx: { fieldTimestamps: { name: 1710500000123 } } });
    const create = { organizationId: 'o', data: [{ id: 'a' }] };
    expect(await upgraded(['thing', 'create'], create)).toEqual(create);
    // The upgrade of a key reads the variables after this one.
    expect(await upgraded(deleteKey, { organizationId: 'o', things: [{ id: 'a' }] })).toEqual({ organizationId: 'o', rows: [{ id: 'a' }] });
  });

  it('drops the one mutation whose upgrade cannot read it or throws, and goes on with the rest of the queue', async () => {
    const brokenKey = ['broken', 'delete'] as const;
    registerVariablesUpgrade(brokenKey, (variables) => ({ rows: (variables as { things: unknown[] }).things.slice() }));
    const broken = await storedMutationOf(brokenKey, { organizationId: 'o' });
    const unknownShape = await storedMutationOf(deleteKey, { organizationId: 'o', unknownShape: true });
    const healthy = await storedMutationOf(deleteKey, { organizationId: 'o', things: [{ id: 'a' }] });

    const restored = [broken, unknownShape, healthy].flatMap((mutation) => upgradePersistedMutation(mutation) ?? []);

    expect(restored.map(({ state }) => state.variables)).toEqual([{ organizationId: 'o', rows: [{ id: 'a' }] }]);
  });
});
