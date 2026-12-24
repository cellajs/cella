// review:unreviewed

import { getTableName } from 'drizzle-orm';
import { hierarchy } from 'shared';
import { numberedProductTypes } from 'shared/numbered-products';
import { functionSql, inPublic, literal, triggerSql } from '#/db/sql-objects';
import { hasPublishedAt } from '#/db/utils/draft-rows';
import { getEntityTable } from '#/tables';
import type { SideEffectBlock, SideEffectProducer } from '../types';

const assignNumber = 'assign_product_number';

/**
 * A number is the highest in the row's home channel plus one, read behind a lock per home: no two writes read the same highest.
 * The highest row's move or purge frees its number for the next row there, and a tombstone holds its number until its purge.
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

  const rejection = "RAISE EXCEPTION '% is not a numbered table', TG_TABLE_NAME;";
  /** A branch per numbered table and the rejection for any other. With no numbered table the rejection stands alone: an `IF` needs a branch. */
  const perTable = (branch: (table: (typeof tables)[number]) => string) =>
    tables.length === 0
      ? `  ${rejection}`
      : [
          ...tables.map((table, i) => `  ${i === 0 ? 'IF' : 'ELSIF'} TG_TABLE_NAME = ${literal(table.name)} THEN\n${branch(table)}`),
          `  ELSE\n    ${rejection}\n  END IF;`,
        ].join('\n');

  // Each table reads its own ancestor columns: a branch is planned only when it runs, so the others never resolve.
  const homeBranches = perTable(
    ({ home }) => `    home := ${home('NEW')};
    IF TG_OP = 'UPDATE' THEN
      old_home := ${home('OLD')};
    END IF;`,
  );

  // The condition is the text of `homeNumberIndex`: with any other the read scans the table.
  // `#variable_conflict` keeps `home` the variable on a table with a column of that name.
  const highestBranches = perTable(
    ({ name, home }) =>
      `    SELECT coalesce(max(r.number), 0) + 1 INTO NEW.number FROM ${inPublic(name)} r WHERE ${home('r')} = home AND r.number > 0;`,
  );

  // The function returns any other update as it came: the condition spares an edit and CDC's seq stamp its call.
  const changesNumbering = ({ drafts, home }: (typeof tables)[number]) =>
    [
      'NEW.number IS DISTINCT FROM OLD.number',
      `${home('NEW')} IS DISTINCT FROM ${home('OLD')}`,
      ...(drafts ? ['(OLD.published_at IS NULL AND NEW.published_at IS NOT NULL)'] : []),
    ].join(' OR ');

  const triggers = tables.flatMap((table) => {
    const { name, drafts, home } = table;
    const updateTrigger = `${name}_number_update_trigger`;
    const args = drafts ? ['drafts'] : [];
    return [
      // A table numbered for the first time numbers its rows at 0 before its update trigger exists, which would reject that update.
      `DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = ${literal(inPublic(name))}::regclass AND tgname = ${literal(updateTrigger)}) THEN
    WITH numbered AS (
      SELECT r.id, ${home('r')} AS home,
        row_number() OVER (PARTITION BY ${home('r')} ORDER BY r.created_at, r.id) AS rank
      FROM ${inPublic(name)} r
      WHERE r.number = 0${drafts ? ' AND r.published_at IS NOT NULL' : ''}
    ), highest AS (
      SELECT ${home('r')} AS home, max(r.number) AS number FROM ${inPublic(name)} r WHERE r.number > 0 GROUP BY 1
    )
    UPDATE ${inPublic(name)} AS target SET number = coalesce(highest.number, 0) + numbered.rank
    FROM numbered
    LEFT JOIN highest ON highest.home = numbered.home
    WHERE target.id = numbered.id;
  END IF;
END $$;`,
      triggerSql({ name: `${name}_number_trigger`, table: name, event: 'BEFORE INSERT', forEach: 'ROW', function: assignNumber, args }),
      triggerSql({
        name: updateTrigger,
        table: name,
        event: 'BEFORE UPDATE',
        forEach: 'ROW',
        when: changesNumbering(table),
        function: assignNumber,
        args,
      }),
    ];
  });

  // Before the function stops listing its table: a type that left `numberedProducts` would have every write rejected.
  // Only a table that holds such a trigger is locked.
  const dropStaleTriggers = `-- Product numbering: the next number in the row's home channel for a row inserted at 0, a draft as it publishes, or a row that moved
DO $$
DECLARE
  stale record;
BEGIN
  FOR stale IN
    SELECT t.tgname, c.relname FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ${literal(assignNumber)}
      AND c.relname <> ALL (ARRAY[${tables.map(({ name }) => literal(name)).join(', ')}]::text[])
  LOOP
    EXECUTE format('DROP TRIGGER %I ON public.%I', stale.tgname, stale.relname);
  END LOOP;
END $$;`;

  // A definer keeps the highest-number read on `homeNumberIndex`. Under RLS a COALESCE home is never an index condition.
  const assignNumberFunction = functionSql({
    name: assignNumber,
    returns: 'trigger',
    language: 'plpgsql',
    security: 'definer',
    body: `#variable_conflict use_variable
DECLARE
  draft boolean := false;
  publishing boolean := false;
  home uuid;
  old_home uuid;
BEGIN
${homeBranches}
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
  RETURN NEW;
END;`,
  });

  return {
    tag: 'product_numbering',
    title: 'Product numbering, assign_product_number trigger per numbered table',
    sql: [dropStaleTriggers, assignNumberFunction, ...triggers].join('\n--> statement-breakpoint\n'),
    notes: [`Numbered tables (${tables.length}): ${tables.map(({ name, drafts }) => (drafts ? `${name} (drafts)` : name)).join(', ')}`],
  };
}

export const sideEffect: SideEffectProducer = {
  name: 'Product numbering',
  produce: run,
};
