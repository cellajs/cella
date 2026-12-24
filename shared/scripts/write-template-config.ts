// review:reviewed by:flipvanhaaren (2026-12-12, ffe46f1c)

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A leaf of `config.default.ts` the template sets differently; `value` holds TypeScript source text. */
interface TemplateLeaf {
  path: string;
  value?: string;
  replace?: [from: string, to: string];
  remove?: true;
  comment?: string;
}

/** Tokens the scaffolder replaces with the app's display name and slug. */
const name = '__project_name__';
const slug = '__project_slug__';
const domain = `${slug}.example.com`;

/** How a new app's config differs from the template repo's own `config.default.ts`. */
const templateLeaves: readonly TemplateLeaf[] = [
  { path: 'name', value: `'${name}'` },
  { path: 'slug', value: `'${slug}'` },
  { path: 'domain', value: `'${domain}'` },
  { path: 'description', value: `'${name}: powered by Cella.'` },
  { path: 'origin', value: `'https://www.${domain}'` },
  // Off until the app runs a relay of its own.
  { path: 'services.yjs', replace: ['enabled: true', 'enabled: false'] },
  { path: 'statusUrl', value: `'https://status.${domain}'` },
  { path: 'productionUrl', value: `'https://www.${domain}'` },
  { path: 'repositoryUrl', remove: true },
  { path: 'senderEmail', value: `'notifications@${domain}'` },
  { path: 'supportEmail', value: `'support@${domain}'` },
  { path: 'securityEmail', value: `'security@${domain}'` },
  { path: 'has.uploads', value: 'false', comment: 'Off until S3 is configured: files stay in the browser (IndexedDB).' },
  { path: 'cookieVersion', value: "'v1'" },
  { path: 'clientCacheVersion', value: '1' },
  {
    path: 'enabledAuthMethods',
    value: "['passkey', 'totp', 'magic'] as readonly BaseAuthMethods[]",
    comment: 'No `sso` until the app declares a federation.',
  },
  {
    path: 'federations',
    value: '{} as Record<string, FederationConfig>',
    comment:
      "Identity federations institutions sign in through (`sso`). The key is the session's sign-in method, the identities provider slug and the env prefix of the client secret (`SSO_<KEY>_CLIENT_ID` / `SSO_<KEY>_CLIENT_SECRET`); a federation is live when those are set. Every mode but production signs in through its `sandbox`. A tenant's connection identifies one entry and the institution behind it. A new app starts with none; the template's own config declares `surfconext` as a worked example.",
  },
  { path: 'gleapToken', value: "''" },
  {
    path: 'mapStyleUrls',
    value: "{ light: '', dark: '' }",
    comment:
      "MapLibre style URL per color mode for the contact map; empty hides the map. OpenFreeMap needs no key: light 'https://tiles.openfreemap.org/styles/positron', dark 'https://tiles.openfreemap.org/styles/dark'. The CSP allows each style's origin; tiles, fonts and icons must come from that same origin.",
  },
  { path: 'company', value: `{ name: '${name}', email: 'info@${domain}' }` },
];

const indentOf = (line: string) => line.length - line.trimStart().length;
const isCommentLine = (line: string) => /^\s*(\/\/|\/\*\*|\*)/.test(line);

/** Line indexes of the leaf at `path`: its declaration and the last line of its value. */
function locate(lines: string[], path: string, file: string): { start: number; end: number } {
  let from = lines.findIndex((line) => line.startsWith('export const config = {'));
  if (from < 0) throw new Error(`${file}: no \`export const config = {\` literal.`);
  let to = lines.length;
  let depth = 1;
  let found = { start: -1, end: -1 };
  for (const key of path.split('.')) {
    const indent = ' '.repeat(depth * 2);
    const start = lines.findIndex((line, index) => index > from && index < to && line.startsWith(`${indent}${key}:`));
    if (start < 0) throw new Error(`${file}: no leaf \`${path}\` (at \`${key}\`).`);
    const opensBlock = /[{[]$/.test(lines[start]);
    // A value wrapped over lines without a block has no end line to find, and an edit would leave its tail behind.
    if (!opensBlock && !lines[start].endsWith(',')) throw new Error(`${file}: \`${path}\` wraps over lines without opening a block.`);
    // A block ends at the first closing line back on its own indent.
    const end = opensBlock
      ? lines.findIndex((line, index) => index > start && indentOf(line) === indent.length && !isCommentLine(line) && /^\s*[}\]]/.test(line))
      : start;
    if (end < 0) throw new Error(`${file}: the block of \`${path}\` never closes.`);
    found = { start, end };
    from = start;
    to = end + 1;
    depth += 1;
  }
  return found;
}

function commentAbove(lines: string[], index: number): number {
  let start = index;
  while (start > 0 && isCommentLine(lines[start - 1])) start -= 1;
  return start;
}

/** The column the default config wraps its doc comments at. */
const commentWidth = 120;

function renderComment(text: string, indent: string): string[] {
  const oneLine = `${indent}/** ${text} */`;
  if (oneLine.length <= commentWidth) return [oneLine];
  const width = commentWidth - indent.length - 3;
  const rows: string[] = [];
  let row = '';
  for (const word of text.split(' ')) {
    if (row && `${row} ${word}`.length > width) {
      rows.push(row);
      row = word;
    } else row = row ? `${row} ${word}` : word;
  }
  if (row) rows.push(row);
  return [`${indent}/**`, ...rows.map((line) => `${indent} * ${line}`), `${indent} */`];
}

/** `source` with every leaf applied; throws when a leaf or its anchor is gone. */
export function applyLeaves(source: string, leaves: readonly TemplateLeaf[], file: string): string {
  const lines = source.split('\n');
  for (const leaf of leaves) {
    const { start, end } = locate(lines, leaf.path, file);
    const indent = ' '.repeat(indentOf(lines[start]));
    const key = leaf.path.split('.').at(-1);
    if (leaf.remove) {
      const cut = commentAbove(lines, start);
      lines.splice(cut, end + 1 - cut);
      continue;
    }
    const replacement: string[] = [];
    if (leaf.value !== undefined) replacement.push(`${indent}${key}: ${leaf.value},`);
    else if (leaf.replace) {
      const [from, to] = leaf.replace;
      if (!lines[start].includes(from)) throw new Error(`${file}: \`${leaf.path}\` holds no \`${from}\`.`);
      replacement.push(lines[start].replace(from, to));
    } else replacement.push(...lines.slice(start, end + 1));
    const cut = leaf.comment === undefined ? start : commentAbove(lines, start);
    const above = leaf.comment === undefined ? [] : renderComment(leaf.comment, indent);
    lines.splice(cut, end + 1 - cut, ...above, ...replacement);
  }
  return lines.join('\n');
}

/** Edits that give `config.default.ts` an app's shape for `check-config-shape.ts`. */
export const appShapeLeaves: readonly TemplateLeaf[] = [
  {
    path: 'arrangements',
    value:
      "{ 'organization.tabs': { order: ['members', 'settings'], hidden: ['attachments'], dialogs: ['settings'] }, 'user.profile': { order: ['organizations'] } } as Partial<Record<SlotOf<(typeof hierarchy.channelTypes)[number]>, SlotArrangement>>",
  },
  { path: 'has.commentEmails', replace: ['commentEmails: false', 'commentEmails: true'] },
  { path: 'enabledAuthMethods', replace: [", 'sso'", ''] },
  // Most apps declare no federation
  { path: 'federations', value: '{} as Record<string, FederationConfig>' },
];

/** The one app-shape edit outside the config literal: a stricter member policy. */
export const appShapePermissionsEdit = {
  file: 'permissions-config.ts',
  from: "channels.organization.member({ create: 1, read: 1, update: 'own', delete: 'own' });",
  to: 'channels.organization.member({ create: 1, read: 1, update: 0, delete: 0 });',
} as const;

/** One edit of the channel shape: `from` occurs once in `file`, a path from the repo root, and becomes `to`. */
interface ShapeEdit {
  file: string;
  from: string;
  to: string;
  /** Homes the attachments in the project. No template test creates a project: the suites run without this edit. */
  typecheckOnly?: true;
}

/** The channel shape's table, in a folder the migration generator reads; the check writes it and removes the folder again. */
export const channelShapeTable = {
  file: 'backend/src/modules/shape-project/shape-project-db.ts',
  source: `import { uuid } from 'drizzle-orm/pg-core';
import { channelColumns } from '#/db/utils/channel-columns';
import { channelConstraints } from '#/db/utils/channel-relation-columns';
import { defineTable } from '#/db/utils/define-table';

export const projectsTable = defineTable('projects', { ...channelColumns('project'), organizationId: uuid().notNull() }, (table) => [
  ...channelConstraints('projects', table, 'project'),
]);
`,
} as const;

/**
 * Edits that give the repo a `project` channel below the organization that holds every attachment: the registrations an
 * app's first channel takes, without a module of its own. `check-config-shape.ts channels` typechecks all of them, and
 * `app` runs the suites on those that leave the attachments in the organization.
 */
export const channelShapeEdits: readonly ShapeEdit[] = [
  {
    file: 'shared/config/hierarchy-config.ts',
    from: "createRoleRegistry(['admin', 'member'] as const)",
    to: "createRoleRegistry(['admin', 'member', 'participant'] as const)",
  },
  {
    file: 'shared/config/hierarchy-config.ts',
    from: ".organization({ roles: ['admin', 'member'], elevated: ['admin'], drafts: { prepareRoles: ['admin'] } })",
    to: ".organization({ roles: ['admin', 'member', 'participant'], elevated: ['admin'], drafts: { prepareRoles: ['admin'] } })\n  .channel('project', { parent: 'organization', roles: [roles.admin, roles.member] })",
  },
  {
    file: 'shared/config/hierarchy-config.ts',
    from: ".product('attachment', { parent: 'organization', drafts: true })",
    to: ".product('attachment', { parent: 'project', drafts: true })",
    typecheckOnly: true,
  },
  {
    file: 'shared/config/permissions-config.ts',
    from: "    case 'attachment':",
    to: "    case 'project':\n      channels.organization.admin({ create: 1, read: 1, update: 1, delete: 1 });\n      channels.organization.member({ read: 1 });\n      channels.project.admin({ read: 1, update: 1, delete: 1 });\n      channels.project.member({ read: 1 });\n      break;\n    case 'attachment':",
  },
  {
    file: 'shared/config/permissions-config.ts',
    from: "    case 'attachment':\n",
    to: "    case 'attachment':\n      channels.project.admin({ create: 1, read: 1, update: 1, delete: 1 });\n      channels.project.member({ create: 1, read: 1, update: 'own', delete: 'own' });\n",
    typecheckOnly: true,
  },
  { file: 'shared/config/config.default.ts', from: 'nestedType: null } as const],', to: "nestedType: 'project' } as const]," },
  { file: 'shared/config/config.default.ts', from: '      user: 1000,\n', to: '      user: 1000,\n      project: 100,\n' },
  {
    file: 'shared/locales/en/common.json',
    from: '  "organization": "Organization",\n',
    to: '  "organization": "Organization",\n  "project": "Project",\n  "project_other": "Projects",\n',
  },
  {
    file: 'backend/src/db/channel-tables.app.ts',
    from: "import { organizationsTable } from '#/modules/organization/organization-db';",
    to: "import { projectsTable } from '#/modules/shape-project/shape-project-db';\nimport { organizationsTable } from '#/modules/organization/organization-db';",
  },
  {
    file: 'backend/src/db/channel-tables.app.ts',
    from: '{ organization: () => organizationsTable }',
    to: '{ organization: () => organizationsTable, project: () => projectsTable }',
  },
  {
    file: 'backend/src/modules/attachment/attachment-seed-homes.app.ts',
    from: 'home: {} }));',
    to: 'home: { projectId: org.id } }));',
    typecheckOnly: true,
  },
  {
    file: 'frontend/src/background-fill.app.ts',
    from: '\n} satisfies Record<ChannelEntityType, (place: BackgroundFillPlace)',
    to: '\n  project: () => [],\n} satisfies Record<ChannelEntityType, (place: BackgroundFillPlace)',
  },
  {
    file: 'frontend/src/routes-config.app.tsx',
    from: '\n} as const satisfies Record<ChannelEntityType, ChannelRouteEntry>;',
    to: "\n  project: { path: '/@{$organizationSlug}/organization' },\n} as const satisfies Record<ChannelEntityType, ChannelRouteEntry>;\n\ndeclare module '~/lib/placements' {\n  interface ChannelEntityByType {\n    project: { entityType: 'project' };\n  }\n}",
  },
];

/**
 * The channel shape's files after its edits, by path.
 * @throws Error stating the edit whose `from` its file holds no longer, or more than once.
 */
export function applyShapeEdits(edits: readonly ShapeEdit[], read: (file: string) => string): Map<string, string> {
  const files = new Map<string, string>();
  for (const { file, from, to } of edits) {
    const source = files.get(file) ?? read(file);
    if (source.split(from).length !== 2)
      throw new Error(`${file} holds \`${from.trim()}\` ${source.includes(from) ? 'more than once' : 'no longer'}: adjust write-template-config.ts.`);
    files.set(
      file,
      source.replace(from, () => to),
    );
  }
  return files;
}

if (import.meta.main) {
  const repoRoot = join(import.meta.dirname, '..', '..');
  const configDir = join(repoRoot, 'shared/config');
  const templatePath = join(configDir, 'config.template.ts');
  // Only the template repo keeps a `config.template.ts`: an app has consumed it.
  if (existsSync(templatePath)) {
    const source = readFileSync(join(configDir, 'config.default.ts'), 'utf8');
    const rendered = applyLeaves(source, templateLeaves, 'config.default.ts');
    if (readFileSync(templatePath, 'utf8') !== rendered) {
      writeFileSync(templatePath, rendered);
      console.info('Wrote shared/config/config.template.ts from config.default.ts.');
    }
    // The app and channel shapes render in memory too: a moved leaf or anchor fails the PR that moves it, not the release PR.
    applyLeaves(source, appShapeLeaves, 'config.default.ts');
    const permissions = readFileSync(join(configDir, appShapePermissionsEdit.file), 'utf8');
    if (!permissions.includes(appShapePermissionsEdit.from)) {
      throw new Error(`${appShapePermissionsEdit.file} no longer holds \`${appShapePermissionsEdit.from}\`: adjust write-template-config.ts.`);
    }
    applyShapeEdits(channelShapeEdits, (file) => readFileSync(join(repoRoot, file), 'utf8'));
    // create-cella edits these paths in a new app: a rename the manifest misses breaks the scaffolder.
    const { remove, empty, copy, link, edit } = JSON.parse(readFileSync(join(repoRoot, 'cella/create-cella.json'), 'utf8')) as {
      remove: string[];
      empty: string[];
      copy: Record<string, string>;
      link: Record<string, string>;
      edit: Record<string, string>;
    };
    const manifestPaths: string[] = [...remove, ...empty, ...Object.keys(copy), ...Object.keys(link), ...Object.values<string>(edit)];
    const missing = manifestPaths.filter((path) => !existsSync(join(repoRoot, path)));
    if (missing.length) throw new Error(`cella/create-cella.json lists paths the template lacks: ${missing.join(', ')}.`);
  }
}
