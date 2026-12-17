// review:unreviewed

// @vitest-environment jsdom
import { dehydrate, hydrate, type MutationFunction, onlineManager, QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('~/query/idb-kv-storage', () => ({
  flushKvWrites: vi.fn(),
  idbKvStorage: () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} }),
}));

const { unsavedStore } = await import('~/modules/common/form/unsaved-store');
const { unsavedFormIdOf, unsavedFormMeta, restoreRefusedValues } = await import('~/modules/common/form/refused-values');

// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which restoreRefusedValues's Record<string, unknown> values ask for
type Values = { id: string; name: string };

const formId = 'create-item';
const mutationKey = ['item', 'create'];

/** A module's create defaults: all a replay after a reload runs with, as no form is left to catch its refusal. */
const createDefaults = (client: QueryClient, mutationFn: MutationFunction<unknown, Values>) =>
  client.setMutationDefaults(mutationKey, {
    mutationFn,
    onError: (_error, variables: Values, _result, { meta }) => {
      const sentFrom = unsavedFormIdOf(meta);
      if (sentFrom) restoreRefusedValues(sentFrom, variables, () => {});
    },
  });

afterEach(() => {
  onlineManager.setOnline(true);
  unsavedStore.getState().reset();
});

describe('a create refused after a reload', () => {
  it('goes back to the unsaved values of the form that sent it', async () => {
    onlineManager.setOnline(false);
    const sent = new QueryClient();
    createDefaults(sent, async () => ({}));
    const typed = { id: 'r1', name: 'Typed offline' };
    void sent
      .getMutationCache()
      .build(sent, { mutationKey, meta: unsavedFormMeta(formId) })
      .execute(typed)
      .catch(() => {});
    // What the persister stores of the paused create, through JSON as on disk
    const stored = JSON.parse(JSON.stringify(dehydrate(sent))) as ReturnType<typeof dehydrate>;

    const reloaded = new QueryClient();
    createDefaults(reloaded, () => Promise.reject(new Error('Forbidden')));
    hydrate(reloaded, stored);
    onlineManager.setOnline(true);
    await reloaded.resumePausedMutations();

    expect(unsavedStore.getState().getForm(formId)).toEqual(typed);
  });
});
