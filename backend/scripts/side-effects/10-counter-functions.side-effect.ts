// review:unreviewed

import { functionSql } from '#/db/sql-objects';
import { activityAtKeySql, seqKeySql } from '#/modules/entities/counter-keys';
import type { SideEffectBlock } from './combine-side-effects';

/** Increments have no floor: a count below zero is a counting bug that CDC's counter verify finds. */
export function sideEffect(): SideEffectBlock {
  const body = `DECLARE
  result jsonb := existing;
  -- The sequence the deltas reserve their range from
  reserved_from bigint := COALESCE((existing->>'sequence')::bigint, 0);
  k text;
  v text;
BEGIN
  FOR k, v IN SELECT * FROM jsonb_each_text(deltas)
  LOOP
    IF ${seqKeySql('k')} THEN
      -- A frontier or last-move delta is an offset in the reserved range: only the row knows where the range starts
      result := result || jsonb_build_object(
        k, GREATEST(COALESCE((result->>k)::bigint, 0), reserved_from + v::bigint)
      );
    ELSIF ${activityAtKeySql('k')} THEN
      -- Activity stamps (epoch ms): keep the max, the signal only moves forward
      result := result || jsonb_build_object(
        k, GREATEST(COALESCE((result->>k)::bigint, 0), v::bigint)
      );
    ELSE
      result := result || jsonb_build_object(
        k, COALESCE((result->>k)::bigint, 0) + v::bigint
      );
    END IF;
  END LOOP;
  RETURN result;
END;`;

  const applyFlushDeltas = functionSql({
    name: 'apply_flush_deltas',
    params: 'existing jsonb, deltas jsonb',
    returns: 'jsonb',
    language: 'plpgsql',
    attributes: 'IMMUTABLE STRICT PARALLEL SAFE',
    // Called once per counter row of a CDC flush, and reads no relation.
    security: 'unpinnedInvoker',
    body,
  });

  return {
    title: 'Counter functions, apply_flush_deltas',
    sql: `-- JSONB counter delta merging, for CDC's prepared-statement-compatible counter upserts.
${applyFlushDeltas}
`,
    notes: ['Function: apply_flush_deltas(existing jsonb, deltas jsonb) → jsonb'],
  };
}
