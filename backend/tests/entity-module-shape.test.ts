// review:unreviewed

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { appConfig, hierarchy, policyMatrix } from 'shared';
import { describe, expect, it } from 'vitest';
import { ltiTabChannelTypes } from '#/modules/lti-platform/helpers/context-channel';

/**
 * One way to write an entity module (the add-entity skill): a failure is a file or a registration to change, never this test.
 * Every title starts with `entity module shape`: the channel shape of `check-config-shape.ts` has no module and leaves them out.
 */

const repoRoot = join(import.meta.dirname, '../..');
const backendModules = join(repoRoot, 'backend/src/modules');
const frontendModules = join(repoRoot, 'frontend/src/modules');

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const pascal = (name: string) => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
const entriesOf = (dir: string) => readdirSync(dir, { withFileTypes: true });
const foldersOf = (dir: string) =>
  entriesOf(dir)
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
const collect = (dir: string): string[] =>
  entriesOf(dir).flatMap((entry) => (entry.isDirectory() ? collect(join(dir, entry.name)) : [join(dir, entry.name)]));
const read = (path: string) => readFileSync(join(repoRoot, path), 'utf8');

const entityTypes: readonly string[] = [...hierarchy.channelTypes, ...hierarchy.productTypes];

/** The backend files every entity module has, as `<name>-<kind>.ts`. */
const backendKinds = ['db', 'schema', 'routes', 'handlers', 'queries', 'mocks', 'module'];

describe('entity module shape: module folders', () => {
  it('every folder under modules/ holds a declaration named after it', () => {
    const missing = [
      ...foldersOf(backendModules)
        .filter((name) => !existsSync(join(backendModules, name, `${name}-module.ts`)))
        .map((name) => `backend/src/modules/${name}/${name}-module.ts`),
      ...foldersOf(frontendModules)
        .filter((name) => !['ts', 'tsx'].some((extension) => existsSync(join(frontendModules, name, `${name}-module.${extension}`))))
        .map((name) => `frontend/src/modules/${name}/${name}-module.tsx`),
    ];
    expect(missing).toEqual([]);
  });
});

describe.each(entityTypes)('entity module shape: the %s module', (entityType) => {
  const name = kebab(entityType);
  const backendFolder = `backend/src/modules/${name}`;

  it('has the files of an entity module', () => {
    const expected = [
      ...backendKinds.map((kind) => `${backendFolder}/${name}-${kind}.ts`),
      `${backendFolder}/operations`,
      `frontend/src/modules/${name}/query.ts`,
    ];
    expect(expected.filter((path) => !existsSync(join(repoRoot, path)))).toEqual([]);
  });

  it('starts every file in its backend folder with its name', () => {
    const strays = entriesOf(join(repoRoot, backendFolder))
      .filter((entry) => entry.isFile() && !entry.name.startsWith(`${name}-`))
      .map((entry) => entry.name);
    expect(strays).toEqual([]);
  });

  it('exports its schema, routes, handlers and mocks under the names the other modules use', () => {
    const expected = [
      [`${name}-schema.ts`, `${entityType}Schema`],
      [`${name}-routes.ts`, `${entityType}Routes`],
      [`${name}-handlers.ts`, `${entityType}Handlers`],
      [`${name}-mocks.ts`, `mock${pascal(entityType)}`],
      [`${name}-mocks.ts`, `mock${pascal(entityType)}Response`],
    ];
    const missing = expected
      .filter(
        ([file, exported]) => !new RegExp(`^export (?:const|function|async function) ${exported}\\b`, 'm').test(read(`${backendFolder}/${file}`)),
      )
      .map(([file, exported]) => `${file}: ${exported}`);
    expect(missing).toEqual([]);
  });

  it('lists collection paths before item paths', () => {
    const late = read(`${backendFolder}/${name}-routes.ts`)
      .split('createXRoutes(')
      .slice(1)
      .flatMap((routeSet) => {
        const paths = [...routeSet.matchAll(/^\s+path: '([^']+)'/gm)].map(([, path]) => path);
        const firstItem = paths.findIndex((path) => path.includes('{'));
        return firstItem === -1 ? [] : paths.slice(firstItem).filter((path) => !path.includes('{'));
      });
    expect(late).toEqual([]);
  });

  it('keeps its handlers in route order', () => {
    const routeNames = [...read(`${backendFolder}/${name}-routes.ts`).matchAll(/^ {2}(\w+): xRoute\(/gm)].map(([, route]) => route);
    const outOfOrder = read(`${backendFolder}/${name}-handlers.ts`)
      .split('new OpenAPIHono')
      .slice(1)
      .flatMap((app) => {
        const handled = [...app.matchAll(/\.openapi\(\s*\w+\.(\w+)/g)].map(([, route]) => route);
        return handled.filter((route, index) => index > 0 && routeNames.indexOf(route) < routeNames.indexOf(handled[index - 1]));
      });
    expect(outOfOrder).toEqual([]);
  });
});

describe('entity module shape: registrations no type check finds', () => {
  it('no list of product types holds a switched-off type', () => {
    const switchedOff: readonly string[] = appConfig.switchedOffProductTypes;
    const lists: Record<string, readonly string[]> = {
      seenTrackedProductTypes: appConfig.seenTrackedProductTypes,
      memberCountProductTypes: appConfig.memberCountProductTypes,
    };
    const offenders = Object.entries(lists).flatMap(([list, types]) =>
      types.filter((type) => switchedOff.includes(type)).map((type) => `${list}: ${type}`),
    );
    expect(offenders).toEqual([]);
  });

  it("every channel role has a row in the policy's `case 'user'`, `({})` for a role that reads nobody", () => {
    const rows = policyMatrix.user ?? [];
    const missing = hierarchy.channelTypes.flatMap((channelType) =>
      hierarchy
        .getInviteRoles(channelType)
        .filter((role) => !rows.some((row) => row.channelType === channelType && row.role === role))
        .map((role) => `${channelType}.${role}`),
    );
    expect(missing).toEqual([]);
  });

  it('a channel type that holds LTI tabs has a `$ltiTab` route on its page', () => {
    const routesRoot = join(repoRoot, 'frontend/src/routes/_app');
    const tabRoutes = collect(routesRoot)
      .filter((file) => file.endsWith('/$ltiTab.tsx'))
      .map((file) => `/${relative(routesRoot, file)}`);
    const missing = ltiTabChannelTypes.filter((channelType) => {
      const page = kebab(channelType);
      const folders = channelType === 'organization' ? ['/organization/'] : [`/${page}.$slug/`, `/${page}/$slug/`];
      return !tabRoutes.some((file) => folders.some((folder) => file.includes(folder)));
    });
    expect(missing).toEqual([]);
  });
});
