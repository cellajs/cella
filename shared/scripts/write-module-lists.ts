// review:unreviewed

import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A table a module declares for an entity type. */
interface EntityTable {
  type: string;
  table: string;
  /** Import specifier of the file that declares it. */
  source: string;
}

const srcDir = join(import.meta.dirname, '..', '..', 'backend', 'src');

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The files below `backend/src/modules` that match `pattern`, as import specifiers with their text. */
const moduleFiles = (pattern: string) =>
  globSync(`modules/${pattern}`, { cwd: srcDir })
    .map((file) => file.replaceAll('\\', '/'))
    .sort(compare)
    .map((file) => ({ source: `#/${file.replace(/\.ts$/, '')}`, text: readFileSync(join(srcDir, file), 'utf8') }));

/** The tables whose definition spreads `<helper>('<type>')`, by type. */
function entityTables(files: ReturnType<typeof moduleFiles>, helper: 'channelColumns' | 'productColumns'): EntityTable[] {
  const spread = new RegExp(`\\.\\.\\.${helper}\\('(\\w+)'\\)`);
  return files
    .flatMap(({ source, text }) =>
      text.split(/^export const /m).flatMap((declaration) => {
        const table = /^(\w+) = defineTable\(/.exec(declaration)?.[1];
        const type = spread.exec(declaration)?.[1];
        return table && type ? [{ type, table, source }] : [];
      }),
    )
    .sort((a, b) => compare(a.type, b.type));
}

const importLine = (name: string, source: string) => `import { ${name} } from '${source}';`;

const importLines = (tables: EntityTable[]) => tables.map(({ table, source }) => importLine(table, source));

const getterLines = (tables: EntityTable[]) => tables.map(({ type, table }) => `  ${type}: () => ${table},`);

/** The four lists by path below `backend/src`; `satisfies` in each makes a type without a table or mock a type error. */
export function renderModuleLists(): Map<string, string> {
  const tableFiles = moduleFiles('**/*-db.ts');
  const channels = entityTables(tableFiles, 'channelColumns');
  const products = entityTables(tableFiles, 'productColumns');
  const mockFiles = moduleFiles('**/*-mocks.ts');
  const mocks = products.flatMap(({ type }) => {
    const name = `mock${type[0].toUpperCase()}${type.slice(1)}`;
    const file = mockFiles.find(({ text }) => new RegExp(`^export (?:const|function) ${name}\\b`, 'm').test(text));
    return file ? [{ type, name, source: file.source }] : [];
  });

  const lists: Record<string, string[]> = {
    'modules.gen.ts': [
      '/** Importing this file runs each `defineBackendModule` call, which fills the routes, the mutation bus and the jobs. */',
      // One folder deep: an entity named `module` has a `create-module.ts` among its operations.
      ...moduleFiles('*/*-module.ts').map(({ source }) => `import '${source}';`),
    ],
    // Apart from the product tables, which read this list while they load.
    'db/channel-tables.gen.ts': [
      "import type { ChannelEntityType } from 'shared';",
      "import type { ChannelTable } from '#/db/utils/channel-relation-columns';",
      ...importLines(channels),
      '',
      '/** Channel tables by type. Lazy getters: drizzle-kit loads each `*-db.ts` file by itself, before the tables it refers to. */',
      'export const channelTables = {',
      ...getterLines(channels),
      '} satisfies Record<ChannelEntityType, () => ChannelTable>;',
    ],
    'db/product-tables.gen.ts': [
      "import type { ProductEntityType } from 'shared';",
      ...importLines(products),
      "import type { ResolvableTable } from '#/tables';",
      '',
      '/** Product tables by type, as lazy getters; `tables.ts` resolves them into `entityTables`. */',
      'export const productTables = {',
      ...getterLines(products),
      '} satisfies Record<ProductEntityType, () => ResolvableTable>;',
    ],
    'mocks/product-mocks.gen.ts': [
      "import type { ProductEntityType } from 'shared';",
      "import type { ProductMockFn } from '#/mocks/product-mock-registry';",
      ...mocks.map(({ name, source }) => importLine(name, source)),
      '',
      '/** The mock of each product type, `mock<Type>` in a `*-mocks.ts` file. */',
      'export const productMocksByType = {',
      ...mocks.map(({ type, name }) => `  ${type}: ${name},`),
      '} as const satisfies Record<ProductEntityType, ProductMockFn>;',
    ],
  };
  const header = '// Written by `pnpm modules:write` from the files in `backend/src/modules`: never edit it.';
  return new Map(Object.entries(lists).map(([file, lines]) => [file, [header, '', ...lines, ''].join('\n')]));
}

if (import.meta.main) {
  for (const [file, rendered] of renderModuleLists()) {
    const path = join(srcDir, file);
    if (existsSync(path) && readFileSync(path, 'utf8') === rendered) continue;
    writeFileSync(path, rendered);
    console.info(`Wrote backend/src/${file}.`);
  }
}
