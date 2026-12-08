/** Method syntax keeps a react-query `UseMutationResult` structurally assignable under strictFunctionTypes without a cast, via method-parameter bivariance. */
interface MutationHandles<TData, TVars, TOptions> {
  mutate(variables: TVars, options?: TOptions): void;
  mutateAsync(variables: TVars, options?: TOptions): Promise<TData>;
}

/**
 * The mutation with a `mutate` and `mutateAsync` that take the caller's input: `toVariables` builds the stored
 * variables as the edit is made, its stx included. Null sends nothing, and `mutateAsync` then answers undefined.
 */
export function withVariablesFrom<
  TMutation extends MutationHandles<TData, TVars, TOptions>,
  TData,
  TVars,
  TOptions,
  TInput,
  TBuilt extends TVars | null,
>(mutation: TMutation & MutationHandles<TData, TVars, TOptions>, toVariables: (input: TInput) => TBuilt) {
  const mutate = (input: TInput, options?: TOptions) => {
    const variables = toVariables(input);
    if (variables !== null) mutation.mutate(variables, options);
  };

  const mutateAsync = async (input: TInput, options?: TOptions): Promise<TData | (null extends TBuilt ? undefined : never)> => {
    const variables = toVariables(input);
    // Cast: undefined is in the answer's type whenever `toVariables` may answer null.
    return variables === null ? (undefined as never) : mutation.mutateAsync(variables, options);
  };

  return { ...mutation, mutate, mutateAsync };
}
