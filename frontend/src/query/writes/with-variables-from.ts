// review:unreviewed

/** Method syntax keeps `UseMutationResult` assignable under strictFunctionTypes, by method-parameter bivariance. */
interface MutationHandles<TData, TVars, TOptions> {
  mutate: (variables: TVars, options?: TOptions) => void;
  mutateAsync: (variables: TVars, options?: TOptions) => Promise<TData>;
}

/** `toVariables` builds the stored variables, an update's `stx` included, when the edit is made; null sends nothing. */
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
    // Cast: undefined is in the return type whenever `toVariables` can return null.
    return variables === null ? (undefined as never) : mutation.mutateAsync(variables, options);
  };

  return { ...mutation, mutate, mutateAsync };
}
