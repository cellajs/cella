/** Run with `vars`, already coalesced, or nothing to send. */
export type PreparedVars<TVars> = { kind: 'run'; vars: TVars } | { kind: 'coalesced' } | { kind: 'noop' };

/** `mutateAsync` resolves with it for a coalesced or no-op intent: a removed mutation never settles its promise. */
export const coalescedResult = Symbol('coalesced');

/** Method syntax keeps `UseMutationResult` assignable under strictFunctionTypes, by method-parameter bivariance. */
interface MutationHandles<TData, TVars> {
  mutate(variables: TVars, options?: unknown): void;
  mutateAsync(variables: TVars, options?: unknown): Promise<TData>;
}

/** Spread over the plain mutation: `{ ...mutation, ...buildPreparedHandlers(mutation, prepare) }`. */
export function buildPreparedHandlers<TData, TVars, TInput>(
  mutation: MutationHandles<TData, TVars>,
  prepare: (input: TInput) => PreparedVars<TVars>,
) {
  const mutate = (input: TInput, options?: unknown) => {
    const prepared = prepare(input);
    if (prepared.kind === 'run') mutation.mutate(prepared.vars, options);
  };

  const mutateAsync = async (input: TInput, options?: unknown): Promise<TData | typeof coalescedResult> => {
    const prepared = prepare(input);
    if (prepared.kind === 'run') return mutation.mutateAsync(prepared.vars, options);
    return coalescedResult;
  };

  return { mutate, mutateAsync };
}
