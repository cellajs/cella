/**
 * Codemod: the permission code names its functions and types with the words its comments use.
 *
 * `rewrite` renames every whole-word use of an old identifier (`IDENTIFIERS`) in a .ts, .tsx, .mts, .md, .mdx or
 * .jsonc file under the roots, comments and `vi.mock` factories included, and re-points what names a renamed file
 * (`MODULES`): a quoted path that ends in its base name, and the base name with its `.ts` extension in prose.
 * `inventory` lists the same without writing. A second run changes nothing.
 *
 * It renames no property: `memberships` of an `Access`, `row` of a `RowToCheck` and `subject` of a role assignment or a
 * readers audience are the compiler's to find, and the README's to name where a cast hides them.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/plain-names.ts inventory backend frontend shared
 *   pnpm exec tsx cella/alignments/<id>/plain-names.ts rewrite   backend frontend shared
 *   pnpm exec tsx cella/alignments/<id>/plain-names.ts rewrite --group refusals backend
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git', '.claude', '.scratch', '.todos']);
const SCANNED = new Set(['.ts', '.tsx', '.mts', '.md', '.mdx', '.jsonc']);

/** One set of renames: old identifier to new, and old file base name to new. */
interface Group {
  identifiers: Record<string, string>;
  modules: Record<string, string>;
}

/** The renames by the commit that made them; `--group` runs one alone. */
const GROUPS: Record<string, Group> = {
  // A grant is what a role gives, a scope is an access scope alone, and an SQL condition ends in `Where`.
  grants: {
    identifiers: {
      publishedRowsPredicate: 'publishedWhere',
      ownDraftsPredicate: 'ownDraftsWhere',
      visibleUserFilter: 'visibleUsersWhere',
      buildSubtreeCoverWhere: 'rowsBelowWhere',
      ActionScope: 'Grant',
      ScopesByAction: 'GrantsByAction',
      resolveScopes: 'grantsOf',
      ReadScope: 'ReadGrants',
      readScopeOf: 'readGrantsOf',
      readScopeWhere: 'readGrantsWhere',
      requestScope: 'requestOrganization',
      requestScopeWhere: 'requestOrganizationWhere',
      ScopeContext: 'TenantOrgIdsContext',
      resolveChannelInScope: 'resolveChannelInTenant',
      validateAncestorScope: 'validateAncestorIds',
      archiveVeto: 'archiveCloses',
      isArchivedFor: 'archiveClosesFor',
      isJoinArchived: 'archiveClosesJoin',
      checkAccessBatch: 'checkAccessPerRow',
      checkAccessFanout: 'checkAccessPerActor',
      orgWide: 'wholeOrganization',
      scopeWhereByType: 'readableWhereByType',
      RoleGrant: 'RoleAssignment',
      mayGrantRole: 'mayAssignRole',
      checkRoleGrant: 'checkRoleAssignment',
      useCanGrantRole: 'useCanAssignRole',
    },
    modules: {
      'published-predicate': 'draft-rows',
      'subtree-cover': 'rows-below',
      'read-scope': 'read-grants',
      'request-scope': 'request-organization',
      'archive-veto': 'archive-closes',
      'role-grant': 'role-assignment',
      'validate-ancestor-scope': 'validate-ancestor-ids',
    },
  },
  // A refusal at request time is `require*`, a check at load `validate*`.
  refusals: {
    identifiers: {
      assertNotArchived: 'requireUnarchived',
      assertRoleGrant: 'requireRoleAssignment',
      assertManagesMember: 'requireMemberManagement',
      assertReadsPeople: 'requirePeopleRead',
      assertListReadThroughBuilders: 'requireReadBuilder',
      assertNoWriteBetween: 'requireNoWriteBetween',
      assertPreconditionsChecked: 'requirePreconditionsChecked',
      assertDeclaredResponse: 'requireDeclaredResponse',
      assertSwitchOn: 'requireSwitchOn',
      assertTenantRoom: 'requireTenantRoom',
      assertBundlesAvailable: 'requireBundlesAvailable',
      assertFiles: 'requireSafeFiles',
      assertClaimValuesFree: 'requireClaimValuesFree',
      assertLtiConnectionRoom: 'requireLtiConnectionRoom',
      assertLtiTabOpens: 'requireLtiTabOpens',
      assertAuthenticationRequest: 'requireValidAuthenticationRequest',
      assertLaunchAllowed: 'requireLaunchAllowed',
      assertScopesGrantable: 'requireScopesGrantable',
      assertFieldsRequested: 'requireFieldsRequested',
      assertTransport: 'requireAllowedTransport',
      assertMayUploadAttachments: 'requireUploadAllowed',
      assertInvites: 'requireInviteAllowed',
      assertKeyIssuer: 'requireKeyIssuer',
      assertTenantQuota: 'requireTenantQuota',
      assertTenantInvites: 'requireTenantInvites',
      assertTenantPublicSharing: 'requireTenantPublicSharing',
      assertMaterializeWindow: 'requireMaterializeWindow',
      assertDescriptionEditable: 'requireDescriptionEditable',
      assertBlockMediaUrls: 'requireBlockMediaUrls',
      assertBlockFields: 'requireBlockFields',
      assertCanEnable: 'requireCanEnable',
      assertNoShareColumns: 'validateNoShareColumns',
      assertNoAncestorColumns: 'validateNoAncestorColumns',
      assertGuardOrder: 'validateGuardOrder',
      assertRouteShape: 'validateRouteShape',
      assertMountPath: 'validateMountPath',
      assertSendsLisRoles: 'validateLisRoles',
      assertLeastRoleAdministersNothing: 'validateLeastRoleAdministersNothing',
      assertBroughtAlongRolesOpenNothing: 'validateBroughtAlongRolesOpenNothing',
      assertRoleOrder: 'validateRoleOrder',
      assertParentManagersElevated: 'validateParentManagers',
      assertContextRoles: 'validateContextRoles',
      assertKeyContract: 'validateKeyContract',
    },
    modules: {
      'assert-claim-values-free': 'require-claim-values-free',
      'assert-lti-connection-room': 'require-lti-connection-room',
      'assert-materialize-window': 'require-materialize-window',
    },
  },
  // What a check is about is a row to check, a role on a channel is a binding, and a bound row's column names its host.
  rows: {
    identifiers: {
      SubjectForPermission: 'RowToCheck',
      buildSubjectFromEntity: 'rowToCheck',
      buildSubject: 'rowToCheckFrom',
      buildPeopleSubject: 'peopleToCheck',
      unboundSubject: 'unboundRow',
      canSubject: 'toCheckFor',
      validateSubject: 'validateRowToCheck',
      AccessMembership: 'Binding',
      bindingOf: 'productBindingOf',
      bindingColumnOf: 'hostColumnOf',
      bindingTables: 'productBindingTables',
    },
    modules: {
      'build-subject': 'row-to-check',
      'binding-columns': 'host-columns',
    },
  },
};

/** The text with a group's renames applied, and how often each old name was found. */
function rename(text: string, { identifiers, modules }: Group): { text: string; found: Map<string, number> } {
  const found = new Map<string, number>();
  const count = (name: string) => found.set(name, (found.get(name) ?? 0) + 1);

  const names = new RegExp(`\\b(${Object.keys(identifiers).join('|')})\\b`, 'g');
  let next = text.replace(names, (old) => {
    count(old);
    return identifiers[old];
  });

  const bases = Object.keys(modules).join('|');
  // A quoted path whose last segment is a renamed file, with or without `.test` and its extension.
  const quoted = new RegExp(`(['"\`])([^'"\`\\n]*/)(${bases})((?:\\.test)?(?:\\.tsx?)?)\\1`, 'g');
  next = next.replace(quoted, (_, quote: string, folder: string, old: string, tail: string) => {
    count(`${old}.ts`);
    return `${quote}${folder}${modules[old]}${tail}${quote}`;
  });
  // The file named in prose: `read-scope.ts`.
  const named = new RegExp(`(?<![\\w-])(${bases})((?:\\.test)?\\.ts)\\b`, 'g');
  next = next.replace(named, (_, old: string, tail: string) => {
    count(`${old}.ts`);
    return `${modules[old]}${tail}`;
  });

  return { text: next, found };
}

function* filesUnder(path: string): Generator<string> {
  if (statSync(path).isFile()) {
    yield path;
    return;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* filesUnder(join(path, entry.name));
    } else if (SCANNED.has(extname(entry.name))) {
      yield join(path, entry.name);
    }
  }
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { group: { type: 'string', multiple: true } } });
const [mode = 'inventory', ...roots] = positionals;
const groups = values.group ?? Object.keys(GROUPS);
const unknown = groups.filter((group) => !(group in GROUPS));

if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0 || unknown.length > 0) {
  console.error(`Usage: plain-names.ts <inventory|rewrite> [--group ${Object.keys(GROUPS).join('|')}] <roots…>`);
  process.exit(1);
}

let changed = 0;
for (const root of roots.filter(existsSync)) {
  for (const file of filesUnder(root)) {
    const before = readFileSync(file, 'utf8');
    let text = before;
    const found = new Map<string, number>();
    for (const group of groups) {
      const result = rename(text, GROUPS[group]);
      text = result.text;
      for (const [name, times] of result.found) found.set(name, (found.get(name) ?? 0) + times);
    }
    if (text === before) continue;
    changed++;
    console.info(`${file}: ${[...found].map(([name, times]) => `${name} x${times}`).join(', ')}`);
    if (mode === 'rewrite') writeFileSync(file, text);
  }
}
console.info(`${mode === 'rewrite' ? 'Rewrote' : 'Would rewrite'} ${changed} file(s).`);
