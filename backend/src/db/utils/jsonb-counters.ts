// review status:unreviewed

/** SQL text reading a jsonb key as a non-negative int, with the key inlined for contexts that reject parameters. */
export const jsonbIntRaw = (tableAndCol: string, key: string) => {
  const safeKey = key.replace(/'/g, "''");
  return `GREATEST(0, COALESCE((${tableAndCol}->>'${safeKey}')::int, 0))`;
};
