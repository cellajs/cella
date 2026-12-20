// review:unreviewed

import { activityAtKeySql, frontierKeySql } from '#/modules/entities/counter-keys';
import type { SideEffectBlock, SideEffectProducer } from '../types';

/** Increments have no floor: a count below zero is a counting bug that CDC's books verify finds. */
async function run(): Promise<SideEffectBlock> {
  const migrationSql = `-- Counter Functions Setup
-- PL/pgSQL helper for JSONB counter delta merging.
-- Used by CDC for prepared-statement-compatible counter upserts.

-- The function it replaces took a frontier as a sequence value: a CDC that still sends one fails its flush until it restarts.
DROP FUNCTION IF EXISTS apply_count_deltas(jsonb, jsonb);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION apply_flush_deltas(existing jsonb, deltas jsonb)
RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
AS $$
DECLARE
  result jsonb := COALESCE(existing, '{}'::jsonb);
  -- The sequence the deltas reserve their range from
  reserved_from bigint := COALESCE((existing->>'sequence')::bigint, 0);
  k text;
  v text;
BEGIN
  FOR k, v IN SELECT * FROM jsonb_each_text(deltas)
  LOOP
    IF ${frontierKeySql('k')} THEN
      -- A frontier delta is a position in the reserved range: only the row knows where the range starts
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
END;
$$;
`;

  return {
    tag: 'counter_functions',
    title: 'Counter functions, apply_flush_deltas',
    sql: migrationSql,
    notes: ['Function: apply_flush_deltas(existing jsonb, deltas jsonb) → jsonb'],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Counters',
  produce: run,
};
