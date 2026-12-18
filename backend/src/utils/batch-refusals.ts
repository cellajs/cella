// review:unreviewed

export interface RefusalState {
  refusedIds: string[];
  refusalReasons: Record<string, string[]>;
}

/** @public */
export const createRefusalState = (): RefusalState => ({ refusedIds: [], refusalReasons: {} });
