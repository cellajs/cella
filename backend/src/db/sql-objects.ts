// review:unreviewed

/** The login that owns every relation and function in `public`. */
const owner = 'admin_role';

/**
 * A quoted identifier.
 * @throws For a name past 63 bytes, which Postgres cuts with only a notice.
 */
export const ident = (name: string): string => {
  if (Buffer.byteLength(name) > 63) throw new Error(`Name ${name} is longer than the 63 bytes Postgres keeps`);
  return `"${name.replaceAll('"', '""')}"`;
};

/** A quoted name in `public`. */
export const inPublic = (name: string): string => `public.${ident(name)}`;

/** A quoted string literal. */
export const literal = (value: string): string => `'${value.replaceAll("'", "''")}'`;

interface FunctionSpec {
  name: string;
  /** Parameters with their names, such as `p_code varchar`; empty for a trigger function. */
  params?: string;
  returns: string;
  language: 'plpgsql' | 'sql';
  /** Volatility, strictness and parallel safety, such as `IMMUTABLE STRICT PARALLEL SAFE`. */
  attributes?: string;
  /**
   * `definer` runs as the owner, `invoker` (the default) as the caller: both pin `search_path = pg_catalog, pg_temp`, so a body
   * qualifies its tables with `public.`. `unpinnedInvoker` keeps the caller's path, only for a function that runs once per row: its
   * setting switch per row is not measured yet.
   */
  security?: 'definer' | 'invoker' | 'unpinnedInvoker';
  /** A body between dollar quotes, or a SQL-standard `RETURN` expression, which binds its names at creation and takes no pin. */
  body: string;
}

/** `CREATE OR REPLACE` in `public`, then the owner and no EXECUTE for PUBLIC, in the migration's own transaction. */
export const functionSql = ({ name, params = '', returns, language, attributes, security = 'invoker', body }: FunctionSpec): string => {
  const signature = `${inPublic(name)}(${params})`;
  const standard = body.startsWith('RETURN ');
  const options = [
    `LANGUAGE ${language}`,
    ...(attributes ? [attributes] : []),
    ...(security === 'definer' ? ['SECURITY DEFINER'] : []),
    ...(standard || security === 'unpinnedInvoker' ? [] : ['SET search_path = pg_catalog, pg_temp']),
  ];
  return `CREATE OR REPLACE FUNCTION ${signature} RETURNS ${returns}
${options.join(' ')}
${standard ? body : `AS $$\n${body}\n$$`};
ALTER FUNCTION ${signature} OWNER TO ${owner};
REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC;`;
};

interface TriggerSpec {
  name: string;
  table: string;
  /** When and on what it fires, such as `BEFORE UPDATE` or `AFTER UPDATE OF keys`. */
  event: string;
  forEach: 'ROW' | 'STATEMENT';
  function: string;
  /** String arguments the function reads as `TG_ARGV`. */
  args?: string[];
  /** The `WHEN` condition. */
  when?: string;
  /** The transition table of the deleted rows, for a statement trigger. */
  oldTable?: string;
  /** A constraint trigger checked at commit: Postgres replaces none in place, so it is dropped first. */
  deferred?: true;
}

/** `CREATE OR REPLACE TRIGGER` on a table in `public`, running a function in `public`. */
export const triggerSql = ({ name, table, event, forEach, function: fn, args = [], when, oldTable, deferred }: TriggerSpec): string => {
  const clauses = [
    `${event} ON ${inPublic(table)}`,
    ...(deferred ? ['DEFERRABLE INITIALLY DEFERRED'] : []),
    ...(oldTable ? [`REFERENCING OLD TABLE AS ${ident(oldTable)}`] : []),
    `FOR EACH ${forEach}`,
    ...(when ? [`WHEN (${when})`] : []),
    `EXECUTE FUNCTION ${inPublic(fn)}(${args.map(literal).join(', ')})`,
  ];
  const create = deferred ? `DROP TRIGGER IF EXISTS ${ident(name)} ON ${inPublic(table)};\nCREATE CONSTRAINT TRIGGER` : 'CREATE OR REPLACE TRIGGER';
  return `${create} ${ident(name)} ${clauses.join(' ')};`;
};

const quotedName = '"((?:[^"]|"")+)"';
const functionPattern = new RegExp(`^CREATE OR REPLACE FUNCTION public\\.${quotedName}\\(`, 'gm');
const triggerPattern = new RegExp(
  `^CREATE (?:OR REPLACE |CONSTRAINT )TRIGGER ${quotedName} [^;]*? ON public\\.${quotedName} [^;]*?EXECUTE FUNCTION public\\.${quotedName}\\(`,
  'gm',
);
const unquote = (quoted: string) => quoted.replaceAll('""', '"');

/** The functions and triggers that `functionSql` and `triggerSql` wrote into `sql`, read back from their own forms. */
export const createdObjects = (
  sql: string,
): { functions: string[]; triggers: { tableName: string; triggerName: string; functionName: string }[] } => ({
  functions: [...sql.matchAll(functionPattern)].map(([, name]) => unquote(name)),
  triggers: [...sql.matchAll(triggerPattern)].map(([, triggerName, tableName, functionName]) => ({
    tableName: unquote(tableName),
    triggerName: unquote(triggerName),
    functionName: unquote(functionName),
  })),
});
