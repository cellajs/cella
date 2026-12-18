// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { hierarchy } from 'shared';
import { numberedProductTypes } from 'shared/numbered-products';
import { hasPublishedAt } from '#/db/utils/draft-rows';
import { getEntityTable } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

export const assignNumberFunctionName = 'assign_product_number';
const numberTriggerName = (tableName: string) => `${tableName}_number_trigger`;

/**
 * A number is the highest in the row's home channel plus one, read behind a lock per home: no two writes read the same highest.
 * The highest row's move or purge frees its number for the next row there, and a tombstone holds its number until its purge.
 * A new numbered table's rows at 0 are numbered before its trigger exists, which would refuse that update.
 */
function run(): SideEffectBlock {
  const tables = numberedProductTypes.map((type) => {
    const table = getEntityTable(type);
    if (!('number' in table)) throw new Error(`Numbered product type ${type} has no number column: add numberColumn to its table`);
    const home = (row: string) => {
      const sql = hierarchy.homeIdSql(type, row);
      if (!sql) throw new Error(`Numbered product type ${type} has no channel ancestor`);
      return sql;
    };
    return { name: getTableName(table), drafts: hasPublishedAt(table), home };
  });

  // Each table reads its own ancestor columns: a branch is planned only when it runs, so the others never resolve.
  const homeBranches = tables
    .map(
      ({ name, home }, i) => `  ${i === 0 ? 'IF' : 'ELSIF'} TG_TABLE_NAME = '${name}' THEN
    home := ${home('NEW')};
    IF TG_OP = 'UPDATE' THEN
      old_home := ${home('OLD')};
    END IF;`,
    )
    .join('\n');

  // The condition is the text of `homeNumberIndex`: with any other the read scans the table.
  // `#variable_conflict` keeps `home` the variable on a table with a column of that name.
  const highestBranches = tables
    .map(
      ({ name, home }, i) => `  ${i === 0 ? 'IF' : 'ELSIF'} TG_TABLE_NAME = '${name}' THEN
    SELECT coalesce(max(r.number), 0) + 1 INTO NEW.number FROM public.${name} r WHERE ${home('r')} = home AND r.number > 0;`,
    )
    .join('\n');

  const triggers = tables
    .map(
      ({ name, drafts, home }) => `DROP TRIGGER IF EXISTS ${numberTriggerName(name)} ON ${name};
--> statement-breakpoint
WITH numbered AS (
  SELECT r.id, ${home('r')} AS home,
    row_number() OVER (PARTITION BY ${home('r')} ORDER BY r.created_at, r.id) AS rank
  FROM ${name} r
  WHERE r.number = 0${drafts ? ' AND r.published_at IS NOT NULL' : ''}
), highest AS (
  SELECT ${home('r')} AS home, max(r.number) AS number FROM ${name} r WHERE r.number > 0 GROUP BY 1
)
UPDATE ${name} SET number = coalesce(highest.number, 0) + numbered.rank
FROM numbered
LEFT JOIN highest ON highest.home = numbered.home
WHERE ${name}.id = numbered.id;
--> statement-breakpoint
CREATE TRIGGER ${numberTriggerName(name)} BEFORE INSERT OR UPDATE ON ${name} FOR EACH ROW EXECUTE FUNCTION ${assignNumberFunctionName}(${drafts ? "'drafts'" : ''});`,
    )
    .join('\n--> statement-breakpoint\n');

  const migrationSql = `-- Product numbering: the next number in the row's home channel for a row inserted at 0, a draft as it publishes, or a row that moved
CREATE OR REPLACE FUNCTION public.${assignNumberFunctionName}() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_variable
DECLARE
  draft boolean := false;
  publishing boolean := false;
  home uuid;
  old_home uuid;
BEGIN
${homeBranches}
  ELSE
    RAISE EXCEPTION '% is not a numbered table', TG_TABLE_NAME;
  END IF;
  -- Nested, so a table without drafts never reads published_at
  IF TG_NARGS > 0 AND TG_ARGV[0] = 'drafts' THEN
    draft := NEW.published_at IS NULL;
    IF TG_OP = 'UPDATE' THEN
      publishing := OLD.published_at IS NULL AND NOT draft AND coalesce(NEW.number, 0) = 0;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NOT publishing THEN
    IF NEW.number IS DISTINCT FROM OLD.number THEN
      RAISE EXCEPTION 'Cannot modify number on %', TG_TABLE_NAME
        USING ERRCODE = '23000', CONSTRAINT = TG_NAME, TABLE = TG_TABLE_NAME;
    END IF;
    IF OLD.number = 0 OR home IS NOT DISTINCT FROM old_home THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'INSERT' AND (draft OR coalesce(NEW.number, 0) > 0) THEN
    RETURN NEW;
  END IF;
  -- Held to the commit: the next write of this home reads the highest number after this one is in.
  PERFORM pg_advisory_xact_lock(hashtextextended('product_number:' || TG_TABLE_NAME || ':' || home::text, 0));
${highestBranches}
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION public.${assignNumberFunctionName}() OWNER TO admin_role;
--> statement-breakpoint
${triggers}`;

  return {
    tag: 'product_numbering',
    title: 'Product numbering, assign_product_number trigger per numbered table',
    sql: migrationSql,
    notes: [`Numbered tables (${tables.length}): ${tables.map(({ name, drafts }) => (drafts ? `${name} (drafts)` : name)).join(', ')}`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Product numbering',
  produce: run,
};
