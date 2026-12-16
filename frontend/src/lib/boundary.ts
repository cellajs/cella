// review:reviewed by:flipvanhaaren (2026-12-16, 112bd8cc)

/** Layout around a failed route or an `ErrorNotice`; `root` means none. */
export type BoundaryType = 'root' | 'app' | 'public' | 'auth';

/** The boundary of the nearest layout, from `staticData` entries ordered root first. */
export const boundaryOf = (staticData: readonly ({ boundary?: BoundaryType } | undefined)[]) =>
  staticData.findLast((data) => data?.boundary)?.boundary;
