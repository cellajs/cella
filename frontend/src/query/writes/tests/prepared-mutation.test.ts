// review:unreviewed

import { describe, expect, it, vi } from 'vitest';
import { withVariablesFrom } from '~/query/writes/with-variables-from';

interface Vars {
  id: string;
  value: number;
}

describe('withVariablesFrom', () => {
  it('sends nothing for an input that builds no variables, and settles an awaiting caller at once', async () => {
    const mutation = {
      mutate: vi.fn((_variables: Vars, _options?: unknown) => {}),
      mutateAsync: vi.fn(async (variables: Vars, _options?: unknown) => ({ ok: variables.id })),
    };
    const { mutate, mutateAsync } = withVariablesFrom(mutation, (id: string): Vars | null => (id === 'none' ? null : { id, value: 1 }));

    mutate('none');
    // An awaiting caller, such as a dialog, must not hang on a delete that only cancelled creates.
    await expect(mutateAsync('none')).resolves.toBeUndefined();
    expect(mutation.mutate).not.toHaveBeenCalled();
    expect(mutation.mutateAsync).not.toHaveBeenCalled();

    await expect(mutateAsync('a')).resolves.toEqual({ ok: 'a' });
    expect(mutation.mutateAsync).toHaveBeenCalledExactlyOnceWith({ id: 'a', value: 1 }, undefined);
  });
});
