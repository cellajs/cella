// review status:unreviewed

/** The first line of a squashed history's baseline, naming the newest folder of the history it replaces. */
export const baselineLine = (squashed: string) =>
  `-- Baseline of ${squashed}: a database that applied that folder records this migration as applied.`;

/** The folder a baseline replaces, read from its first line; undefined for any other migration. */
export const squashedFolder = (migrationSql: string) => /^-- Baseline of (\S+):/.exec(migrationSql)?.[1];
