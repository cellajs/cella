// review:unreviewed

export interface RejectionState {
  rejectedIds: string[];
  rejectionReasons: Record<string, string[]>;
}

/** @public */
export const createRejectionState = (): RejectionState => ({ rejectedIds: [], rejectionReasons: {} });
