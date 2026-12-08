/**
 * Codemod: the helpers of `frontend/src/query` read the query client themselves, and a few take fewer arguments.
 *
 * `rewrite` changes each call whose shape matches exactly, on one line or many:
 *   writeKeepingMark(queryClient, key, update)         -> writeKeepingMark(key, update), as each name of CLIENT_FIRST
 *   registerEntityQueryKeys('task', keys, rangeFetch)  -> registerEntityQueryKeys(keys, rangeFetch)
 *   fetchAllPages(fetchPage, rangeChunkSize)           -> fetchAllPages(fetchPage)
 *   createCacheFinder<Task>('task')                    -> (matcher: …) => findInCache<Task>('task', matcher)
 *   tokenPaging((pageToken, signal) => read(pageQuery(limit, pageToken), signal))
 *                                                      -> tokenPaging(limit, (page, signal) => read(page, signal))
 *   prepareProductDelete(queryClient, keys, keys.list.org(organizationId), tasks,
 *     (rows) => ({ tenantId, organizationId, rows, stx: createStxForDelete() }))
 *                                                      -> productDeleteVariables({ tenantId, organizationId }, tasks)
 *   fetchRangeAndPatch(type, organizationId, tenantId, range, keys)
 *                                                      -> fetchRangeAndPatch(type, organizationId, tenantId, range)
 *   insertEntitiesIntoHome(queryClient, rows)          -> writeRows(rows)
 *   prepareProductUpdate(queryClient, keys, { tenantId, organizationId, id, ops }, createKeys)
 *                                                      -> productUpdateVariables({ tenantId, organizationId }, id, ops)
 * `registerEntityQueryKeys` of three arguments drops the first whatever it is.
 * Imports follow each removed export to the one that takes its place, `createCacheFinder` to `findInCache`.
 * A name only the old calls read goes from the imports, such as `pageQuery`, `rangeChunkSize` or `queryClient`.
 * `inventory` lists the same without writing, and each call of an old shape that differs as `by hand`, with the reason.
 * A `productUpdateOptions` config that names `entityType`, and a query client nothing reads after it, are by hand.
 * A call of a name the file declares itself is left alone. A second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/query-call-shapes.ts inventory frontend/src
 *   pnpm exec tsx cella/alignments/<id>/query-call-shapes.ts rewrite   frontend/src
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import ts from 'typescript';

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'gen',
  'drizzle',
  'public',
  'alignments',
  '.git',
  '.claude',
  '.scratch',
  '.todos',
]);
const SCANNED = new Set(['.ts', '.tsx', '.mts']);

/** Helpers that took the query client first, by the fewest and most arguments they take now. */
const CLIENT_FIRST = new Map<string, [number, number]>([
  ['writeKeepingMark', [2, 3]],
  ['cancelKeepingMark', [1, 1]],
  ['removeDetailQueriesById', [2, 2]],
  ['removeDetailQueriesOnceUnobserved', [2, 2]],
  ['removeQueuedUpdates', [2, 2]],
  ['invalidateIfLastMutation', [2, 2]],
  ['invalidateOnMembershipChange', [2, 3]],
  ['spliceRowsIntoLists', [3, 4]],
  ['withQueuedEdits', [2, 2]],
  ['channelCreateOptions', [2, 2]],
  ['channelUpdateOptions', [2, 2]],
  ['channelJoinOptions', [2, 2]],
  ['productUpdateOptions', [1, 1]],
  ['prepareAttachmentDelete', [2, 2]],
]);

const cacheFinderHint = 'call findInCache<T>(type, matcher)';
const productDeleteHint = 'build the variables with productDeleteVariables(context, rows)';
const writeRowsHint = 'write the rows with writeRows(rows)';
const productUpdateHint = 'build the variables with productUpdateVariables(context, id, ops)';

/** Removed exports: the export a file imports in its place, and what a hand edit does with a use the codemod leaves. */
const GONE = new Map<string, { successor?: string; hint: string }>([
  ['createCacheFinder', { successor: 'findInCache', hint: cacheFinderHint }],
  ['pageQuery', { hint: 'tokenPaging(limit, (page, signal) => …) hands its reader the page' }],
  ['prepareProductDelete', { successor: 'productDeleteVariables', hint: productDeleteHint }],
  ['insertEntitiesIntoHome', { successor: 'writeRows', hint: writeRowsHint }],
  ['prepareProductUpdate', { successor: 'productUpdateVariables', hint: productUpdateHint }],
]);

const SHAPED = ['registerEntityQueryKeys', 'fetchAllPages', 'tokenPaging', 'fetchRangeAndPatch', ...CLIENT_FIRST.keys(), ...GONE.keys()];
const ANY_USE = new RegExp(`\\b(${SHAPED.join('|')})\\b`);

type Edit = { start: number; end: number; text: string };
/** The edits of one call, applied together; `shape` names the callee. */
type Rewrite = { shape: string; edits: Edit[] };
type Note = { node: ts.Node; reason: string };
type Analysis = { rewrites: Rewrite[]; notes: Note[] };

const parse = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

const isClient = (node: ts.Expression) =>
  (ts.isIdentifier(node) && (node.text === 'queryClient' || node.text === 'client')) ||
  (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'context' && node.name.text === 'client');

/** An identifier that reads a binding: no property name, import specifier or declared name. */
function isUse(node: ts.Identifier): boolean {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isMethodDeclaration(parent)) && parent.name === node) return false;
  if (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent)) return false;
  if (
    (ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent) || ts.isParameter(parent) || ts.isBindingElement(parent)) &&
    parent.name === node
  )
    return false;
  return true;
}

/** Each identifier under `root` that `keep` accepts. */
function identifiers(root: ts.Node, keep: (node: ts.Identifier) => boolean): ts.Identifier[] {
  const found: ts.Identifier[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && keep(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

/** Names the file declares as a function, class or variable of its own. */
function ownDeclarations(src: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isVariableDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return names;
}

/** Names bound inside `root`: parameters, variables and destructured names. */
function boundNames(root: ts.Node): Set<string> {
  return new Set(
    identifiers(
      root,
      (node) =>
        (ts.isParameter(node.parent) || ts.isVariableDeclaration(node.parent) || ts.isBindingElement(node.parent)) && node.parent.name === node,
    ).map((node) => node.text),
  );
}

/** Drops the first argument up to the second, which then opens the list. */
const dropFirst = (src: ts.SourceFile, first: ts.Node, second: ts.Node, shape: string): Rewrite => ({
  shape,
  edits: [{ start: first.getStart(src), end: second.getStart(src), text: '' }],
});

/** Drops the last argument from the end of the one before it, which keeps a trailing comma. */
const dropLast = (before: ts.Node, last: ts.Node, shape: string): Rewrite => ({
  shape,
  edits: [{ start: before.getEnd(), end: last.getEnd(), text: '' }],
});

/** A helper of CLIENT_FIRST: the client goes when the rest fits the new arity. */
function clientFirst(src: ts.SourceFile, call: ts.CallExpression, name: string, [min, max]: [number, number]): Rewrite | string | null {
  const args = call.arguments;
  const [first, second] = args;
  const oldShape = !!first && isClient(first);
  if (oldShape && second && !args.some(ts.isSpreadElement) && args.length - 1 >= min && args.length - 1 <= max)
    return dropFirst(src, first, second, name);
  if (oldShape || args.length > max) return `${name} takes no query client and ${min === max ? min : `${min} to ${max}`} argument(s)`;
  return null;
}

/** `createCacheFinder<T>('<type>')`, a finder that keeps taking an id or a function. */
function cacheFinder(src: ts.SourceFile, call: ts.CallExpression): Rewrite | string {
  const [type, extraType] = call.typeArguments ?? [];
  const [entityType, extra] = call.arguments;
  if (!type || extraType || !entityType || extra || !ts.isStringLiteralLike(entityType)) return `createCacheFinder is gone: ${cacheFinderHint}`;
  const row = type.getText(src);
  const finder = `(matcher: string | ((row: ${row}) => boolean)) => findInCache<${row}>(${entityType.getText(src)}, matcher)`;
  const bare = ts.isVariableDeclaration(call.parent) || ts.isPropertyAssignment(call.parent);
  return { shape: 'createCacheFinder', edits: [{ start: call.getStart(src), end: call.getEnd(), text: bare ? finder : `(${finder})` }] };
}

/** `tokenPaging(reader)` whose reader builds its one page from `pageQuery(limit, token)`. */
function tokenPaging(src: ts.SourceFile, call: ts.CallExpression): Rewrite | string | null {
  const [reader, newShape] = call.arguments;
  if (!reader || newShape) return null;
  if (!ts.isArrowFunction(reader) && !ts.isFunctionExpression(reader))
    return 'its page reader is no inline function: pass the page size first, and read the page the reader gets';
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'pageQuery') calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(reader.body);
  const [pageQuery] = calls;
  if (!pageQuery) return 'its reader calls no pageQuery: pass the page size first, and read the page the reader gets';
  if (calls.length > 1) return `its reader calls pageQuery ${calls.length} times: pass the page size first, and read the page the reader gets`;
  const [limit, token, extra] = pageQuery.arguments;
  const [param] = reader.parameters;
  if (!param || !ts.isIdentifier(param.name) || param.type || param.initializer || param.dotDotDotToken)
    return 'its first parameter is not a plain name';
  const tokenName = param.name.text;
  if (!limit || !token || extra || !ts.isIdentifier(token) || token.text !== tokenName) return `pageQuery reads no ${tokenName} of its own`;
  if (identifiers(reader.body, (node) => node.text === tokenName && node !== token && isUse(node)).length > 0)
    return `it reads ${tokenName} outside pageQuery`;
  const pageNames = identifiers(
    reader,
    (node) =>
      node.text === 'page' &&
      (isUse(node) || ts.isParameter(node.parent) || ts.isVariableDeclaration(node.parent) || ts.isBindingElement(node.parent)),
  );
  if (pageNames.length > 0) return 'it already names page';
  const bound = boundNames(reader);
  if (identifiers(limit, (node) => isUse(node) && bound.has(node.text)).length > 0) return 'its page size reads a name of the reader';
  // A reader on a line of its own gets the page size on the line above.
  const { character, line } = src.getLineAndCharacterOfPosition(reader.getStart(src));
  const ownLine = src.getLineAndCharacterOfPosition(call.arguments.pos).line < line;
  const size = ownLine ? `${limit.getText(src)},\n${' '.repeat(character)}` : `${limit.getText(src)}, `;
  return {
    shape: 'tokenPaging',
    edits: [
      { start: reader.getStart(src), end: reader.getStart(src), text: size },
      { start: param.name.getStart(src), end: param.name.getEnd(), text: 'page' },
      { start: pageQuery.getStart(src), end: pageQuery.getEnd(), text: 'page' },
    ],
  };
}

/** The organization id of `<keys>.list.org(<organizationId>)`, or null for another list key. */
function orgListOf(src: ts.SourceFile, list: ts.Expression, keys: ts.Expression): string | null {
  if (!ts.isCallExpression(list) || list.arguments.length !== 1) return null;
  const [organizationId] = list.arguments;
  const org = list.expression;
  if (!organizationId || !ts.isPropertyAccessExpression(org) || org.name.text !== 'org') return null;
  const lists = org.expression;
  if (!ts.isPropertyAccessExpression(lists) || lists.name.text !== 'list' || lists.expression.getText(src) !== keys.getText(src)) return null;
  return organizationId.getText(src);
}

/** `prepareProductDelete` whose build answers the four fields `productDeleteVariables` builds and nothing more. */
function productDelete(src: ts.SourceFile, call: ts.CallExpression): Rewrite | string {
  const args = call.arguments;
  const [client, keys, list, rows, build] = args;
  if (!client || !keys || !list || !rows || !build || args.length !== 5 || args.some(ts.isSpreadElement))
    return `prepareProductDelete is gone: ${productDeleteHint}`;
  if (!isClient(client)) return 'its first argument is not the query client';
  const organizationId = orgListOf(src, list, keys);
  if (!organizationId) return `its list key is not ${keys.getText(src)}.list.org(organizationId), the list productDeleteVariables writes`;
  const body = ts.isArrowFunction(build) && ts.isParenthesizedExpression(build.body) ? build.body.expression : undefined;
  const [param, extraParam] = ts.isArrowFunction(build) ? build.parameters : [];
  if (!body || !ts.isObjectLiteralExpression(body) || !param || extraParam || !ts.isIdentifier(param.name))
    return 'its build callback is not one object literal';
  const rowsName = param.name.text;
  const fields = new Map<string, ts.Expression>();
  const extras: string[] = [];
  for (const property of body.properties) {
    if (ts.isShorthandPropertyAssignment(property)) fields.set(property.name.text, property.name);
    else if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)) fields.set(property.name.text, property.initializer);
    else extras.push(property.getText(src));
  }
  extras.push(...[...fields.keys()].filter((name) => !['tenantId', 'organizationId', 'rows', 'stx'].includes(name)));
  if (extras.length > 0) return `its build adds ${extras.join(', ')}: spread it over the answer of productDeleteVariables`;
  const [tenant, organization, built, stx] = [fields.get('tenantId'), fields.get('organizationId'), fields.get('rows'), fields.get('stx')];
  if (!tenant || !organization || !built || !stx) return 'its build sets no tenantId, organizationId, rows or stx';
  const stamps =
    ts.isCallExpression(stx) && ts.isIdentifier(stx.expression) && stx.expression.text === 'createStxForDelete' && stx.arguments.length === 0;
  if (!ts.isIdentifier(built) || built.text !== rowsName || !stamps) return 'its build changes the rows or the stx';
  if (organization.getText(src) !== organizationId) return 'its build names another organization than its list key';
  if (identifiers(tenant, (node) => node.text === rowsName).length > 0) return 'its tenant id reads the rows';
  const field = (name: string, value: ts.Expression) => (value.getText(src) === name ? name : `${name}: ${value.getText(src)}`);
  const text = `productDeleteVariables({ ${field('tenantId', tenant)}, ${field('organizationId', organization)} }, ${rows.getText(src)})`;
  return { shape: 'prepareProductDelete', edits: [{ start: call.getStart(src), end: call.getEnd(), text }] };
}

/** `insertEntitiesIntoHome(queryClient, rows)`, which `writeRows(rows)` does without a list across homes. */
function rowsWriter(src: ts.SourceFile, call: ts.CallExpression): Rewrite | string {
  const [client, rows, extra] = call.arguments;
  if (!client || !rows || extra || !isClient(client) || ts.isSpreadElement(rows)) return `insertEntitiesIntoHome is gone: ${writeRowsHint}`;
  const callee = { start: call.expression.getStart(src), end: call.expression.getEnd(), text: 'writeRows' };
  return { shape: 'insertEntitiesIntoHome', edits: [callee, ...dropFirst(src, client, rows, '').edits] };
}

/** `prepareProductUpdate(queryClient, keys, { tenantId, organizationId, id, ops }, createKeys?)`, no other field. */
function productUpdate(src: ts.SourceFile, call: ts.CallExpression): Rewrite | string {
  const args = call.arguments;
  const [client, keys, variables] = args;
  if (!client || !keys || !variables || args.length > 4 || args.some(ts.isSpreadElement)) return `prepareProductUpdate is gone: ${productUpdateHint}`;
  if (!isClient(client)) return 'its first argument is not the query client';
  if (!ts.isObjectLiteralExpression(variables)) return 'its variables are not an object literal';
  const fields = new Map<string, ts.Expression>();
  for (const property of variables.properties) {
    if (ts.isShorthandPropertyAssignment(property)) fields.set(property.name.text, property.name);
    else if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)) fields.set(property.name.text, property.initializer);
    else return `its variables hold ${property.getText(src)}`;
  }
  const [tenant, organization, id, ops] = [fields.get('tenantId'), fields.get('organizationId'), fields.get('id'), fields.get('ops')];
  if (!tenant || !organization || !id || !ops || fields.size !== 4) return 'its variables are not tenantId, organizationId, id and ops alone';
  const field = (name: string, value: ts.Expression) => (value.getText(src) === name ? name : `${name}: ${value.getText(src)}`);
  const text = `productUpdateVariables({ ${field('tenantId', tenant)}, ${field('organizationId', organization)} }, ${id.getText(src)}, ${ops.getText(src)})`;
  return { shape: 'prepareProductUpdate', edits: [{ start: call.getStart(src), end: call.getEnd(), text }] };
}

/** An `entityType` property in an object `productUpdateOptions` takes, which its keys carry now. */
function updateEntityType(call: ts.CallExpression): ts.Node | undefined {
  return call.arguments
    .filter(ts.isObjectLiteralExpression)
    .flatMap(({ properties }) =>
      properties.filter((property) => property.name && ts.isIdentifier(property.name) && property.name.text === 'entityType'),
    )[0];
}

/** The rewrites and hand edits of one pass over a parsed file. */
function analyze(src: ts.SourceFile): Analysis {
  const rewrites: Rewrite[] = [];
  const notes: Note[] = [];
  const own = ownDeclarations(src);
  const record = (node: ts.Node, result: Rewrite | string | null) => {
    if (typeof result === 'string') notes.push({ node, reason: result });
    else if (result) rewrites.push(result);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && !own.has(node.expression.text)) {
      const name = node.expression.text;
      const args = node.arguments;
      const [first, second, , fourth, fifth, sixth] = args;
      const arity = CLIENT_FIRST.get(name);
      if (arity) record(node, clientFirst(src, node, name, arity));
      if (name === 'productUpdateOptions') {
        const entityType = updateEntityType(node);
        if (entityType) record(entityType, 'productUpdateOptions takes no entityType: its keys carry it');
      } else if (name === 'registerEntityQueryKeys' && first && second && (ts.isStringLiteralLike(first) || args.length === 3))
        record(node, dropFirst(src, first, second, name));
      else if (name === 'registerEntityQueryKeys' && args.length > 3) record(node, 'registerEntityQueryKeys takes the keys and a range fetch alone');
      else if (name === 'fetchAllPages' && first && second && args.length === 2 && ts.isIdentifier(second) && second.text === 'rangeChunkSize')
        record(node, dropLast(first, second, name));
      else if (name === 'fetchRangeAndPatch' && fourth && fifth && !sixth) record(node, dropLast(fourth, fifth, name));
      else if (name === 'fetchRangeAndPatch' && sixth) record(node, 'fetchRangeAndPatch takes the type, organization, tenant and range alone');
      else if (name === 'createCacheFinder') record(node, cacheFinder(src, node));
      else if (name === 'tokenPaging') record(node, tokenPaging(src, node));
      else if (name === 'prepareProductDelete') record(node, productDelete(src, node));
      else if (name === 'insertEntitiesIntoHome') record(node, rowsWriter(src, node));
      else if (name === 'prepareProductUpdate') record(node, productUpdate(src, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return { rewrites, notes };
}

const overlaps = (a: Edit, b: Edit) => a.start === b.start || (a.start < b.end && b.start < a.end);
const spanOf = ({ edits }: Rewrite) => Math.max(...edits.map((edit) => edit.end)) - Math.min(...edits.map((edit) => edit.start));

/** The rewritten source and the shape of each rewrite: an inner call goes first, the call around it in a later pass. */
function rewriteCalls(file: string, source: string): { text: string; shapes: string[] } {
  let text = source;
  const shapes: string[] = [];
  for (let pass = 0; pass < 10; pass += 1) {
    const accepted: Edit[] = [];
    for (const rewrite of analyze(parse(file, text)).rewrites.sort((a, b) => spanOf(a) - spanOf(b))) {
      if (rewrite.edits.some((edit) => accepted.some((other) => overlaps(edit, other)))) continue;
      accepted.push(...rewrite.edits);
      shapes.push(rewrite.shape);
    }
    if (accepted.length === 0) break;
    for (const edit of accepted.sort((a, b) => b.start - a.start)) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  }
  return { text, shapes };
}

/** The statement's whole lines: removing it leaves no blank line. */
function wholeLines(src: ts.SourceFile, node: ts.Node, text = ''): Edit {
  const start = src.text.lastIndexOf('\n', node.getStart(src) - 1) + 1;
  const end = node.getEnd();
  return { start, end: src.text[end] === '\n' ? end + 1 : end, text };
}

/** Imports after the calls changed: a removed export gives way to its successor, a name the calls read alone goes. */
function fixImports(file: string, before: string, text: string): string {
  const src = parse(file, text);
  const readBefore = new Set(identifiers(parse(file, before), isUse).map((node) => node.text));
  const read = new Set(identifiers(src, isUse).map((node) => node.text));
  const imported = new Set(identifiers(src, (node) => ts.isImportSpecifier(node.parent) && node.parent.name === node).map((node) => node.text));
  const edits: Edit[] = [];
  for (const statement of src.statements) {
    const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
    const bindings = clause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const kept: string[] = [];
    for (const element of bindings.elements) {
      const name = element.name.text;
      const successor = element.propertyName ? undefined : GONE.get(name)?.successor;
      if (successor && read.has(successor) && !imported.has(successor)) {
        kept.push(successor);
        imported.add(successor);
      }
      if (!read.has(name) && (readBefore.has(name) || (!element.propertyName && GONE.has(name)))) continue;
      kept.push(element.getText(src));
    }
    if (kept.join() === bindings.elements.map((element) => element.getText(src)).join()) continue;
    if (kept.length === 0 && !clause?.name) {
      edits.push(wholeLines(src, statement));
      continue;
    }
    const multiline = bindings.getText(src).includes('\n');
    const indent = ' '.repeat(src.getLineAndCharacterOfPosition(bindings.elements[0]?.getStart(src) ?? 0).character);
    const list = multiline ? `{\n${kept.map((item) => `${indent}${item},`).join('\n')}\n}` : `{ ${kept.join(', ')} }`;
    edits.push({ start: bindings.getStart(src), end: bindings.getEnd(), text: list });
  }
  let next = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) next = next.slice(0, edit.start) + edit.text + next.slice(edit.end);
  return next;
}

/** Each `x = useQueryClient()` and parameter `x: QueryClient` in document order, and whether its scope reads x. */
function clientDeclarations(src: ts.SourceFile): { node: ts.Identifier; read: boolean }[] {
  const found: { node: ts.Identifier; read: boolean }[] = [];
  const visit = (node: ts.Node): void => {
    const init = ts.isVariableDeclaration(node) ? node.initializer : undefined;
    const fromHook = !!init && ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === 'useQueryClient';
    const typed = ts.isParameter(node) && node.type?.getText(src) === 'QueryClient';
    if (
      (ts.isVariableDeclaration(node) || ts.isParameter(node)) &&
      (fromHook || typed) &&
      ts.isIdentifier(node.name) &&
      !node.name.text.startsWith('_')
    ) {
      const declared = node.name;
      let scope: ts.Node = node.parent;
      while (scope.parent && !ts.isBlock(scope) && !ts.isFunctionLike(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
      found.push({ node: declared, read: identifiers(scope, (id) => id.text === declared.text && id !== declared && isUse(id)).length > 0 });
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return found;
}

/**
 * Calls of an old shape the codemod leaves, each other use of a removed export, and each query client the rewritten
 * `final` text leaves unread, as `line: reason` of `text`.
 */
function handEdits(file: string, text: string, final: string): string[] {
  const src = parse(file, text);
  const { rewrites, notes } = analyze(src);
  const own = ownDeclarations(src);
  const covered = [...notes.map(({ node }) => ({ start: node.getStart(src), end: node.getEnd() })), ...rewrites.flatMap(({ edits }) => edits)];
  const leftovers = identifiers(src, (node) => GONE.has(node.text) && !own.has(node.text) && isUse(node))
    .filter((node) => !covered.some(({ start, end }) => node.getStart(src) >= start && node.getEnd() <= end))
    .map((node) => ({ node, reason: `${node.text} is gone: ${GONE.get(node.text)?.hint}` }));
  const finalClients = clientDeclarations(parse(file, final));
  const unread = clientDeclarations(src)
    .filter((_, index) => finalClients[index]?.read === false)
    .map(({ node }) => ({
      node,
      reason: ts.isParameter(node.parent)
        ? `nothing reads the parameter ${node.text} after the rewrite: drop it and the argument each caller passes`
        : `nothing reads ${node.text} after the rewrite: delete its useQueryClient()`,
    }));
  return [...notes, ...leftovers, ...unread]
    .map(({ node, reason }) => ({ line: src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1, reason }))
    .sort((a, b) => a.line - b.line)
    .map(({ line, reason }) => `${line}: ${reason}`);
}

function* filesUnder(path: string): Generator<string> {
  if (statSync(path).isFile()) {
    yield path;
    return;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* filesUnder(join(path, entry.name));
    } else if (SCANNED.has(extname(entry.name)) && !entry.name.endsWith('.d.ts')) {
      yield join(path, entry.name);
    }
  }
}

const { positionals } = parseArgs({ allowPositionals: true });
const [mode = 'inventory', ...roots] = positionals;

if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: query-call-shapes.ts <inventory|rewrite> <roots…>');
  process.exit(1);
}

let files = 0;
let calls = 0;
let open = 0;
let scanned = 0;
for (const root of roots.filter(existsSync)) {
  for (const file of filesUnder(root)) {
    scanned += 1;
    const before = readFileSync(file, 'utf8');
    if (!ANY_USE.test(before)) continue;
    const { text: called, shapes } = rewriteCalls(file, before);
    const text = shapes.length > 0 ? fixImports(file, before, called) : before;
    if (text !== before) {
      files += 1;
      calls += shapes.length;
      const counts = new Map<string, number>();
      for (const shape of shapes) counts.set(shape, (counts.get(shape) ?? 0) + 1);
      console.info(`${file}: ${[...counts].map(([shape, count]) => `${shape} ${count}`).join(', ')}`);
      if (mode === 'rewrite') writeFileSync(file, text);
    }
    const hand = handEdits(file, mode === 'rewrite' ? text : before, text);
    for (const note of hand) console.info(`by hand  ${file}:${note}`);
    open += hand.length;
  }
}
console.info(`${mode === 'rewrite' ? 'Rewrote' : 'Would rewrite'} ${calls} call(s) in ${files} file(s); ${open} by hand, across ${scanned} scanned.`);
