// review status:unreviewed

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import '#/modules/auth/auth-module';
import { registeredLinkKinds } from '#/modules/auth/core/tokens/operations/open-link-token';
import { linkTokenKinds } from '#/modules/auth/core/tokens/token-policies';

/** Under the three rules these tests pin, a different authenticator can replace `flows/`. */

const backendRoot = join(import.meta.dirname, '..');

const collect = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return collect(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [path] : [];
  });

/** Module paths in imports, side-effect imports, `import()` and `vi.mock`. */
const specifiers = /(?:from\s+|import\s*\(?\s*|vi\.mock\(\s*)['"]([^'"]+)['"]/g;
const authImportsOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(specifiers)]
    .map(([, specifier]) => (specifier.startsWith('.') ? `#/${relative(join(backendRoot, 'src'), resolve(dirname(file), specifier))}` : specifier))
    .filter((path) => path.startsWith('#/modules/auth/'));

/** The one allowed core-to-flow import: `findStepUpFacts` reads which factors the user holds. */
const heldFactorsRead = 'src/modules/auth/core/sessions/sessions-queries.ts: #/modules/auth/flows/mfa/mfa-queries';

/** `main.api.ts` imports this one flow to refuse at boot an `lti` role map opening more than the launched channel. */
const ltiBootCheck = 'src/main.api.ts: #/modules/auth/flows/lti/operations/admit-lti-person';

describe('auth module boundary', () => {
  const files = [...collect(join(backendRoot, 'src')), ...collect(join(backendRoot, 'emails'))];

  it('the rest of the app imports the module through its index only, but the boot check of the lti role map', () => {
    // The module registry loads every module's definition file; everything else goes through the index.
    const allowed = ['#/modules/auth/core', '#/modules/auth/auth-module'];
    const offenders = files
      .filter((file) => !file.includes('/src/modules/auth/'))
      .flatMap((file) =>
        authImportsOf(file)
          .filter((path) => !allowed.includes(path))
          .map((path) => `${relative(backendRoot, file)}: ${path}`),
      )
      .filter((offender) => offender !== ltiBootCheck);
    expect(offenders).toEqual([]);
  });

  it('the core imports no flow and no account surface, but the one read of held factors', () => {
    const offenders = files
      .filter((file) => file.includes('/src/modules/auth/core/'))
      .flatMap((file) => {
        const name = relative(backendRoot, file);
        return authImportsOf(file)
          .filter((path) => path.startsWith('#/modules/auth/flows/') || path.startsWith('#/modules/auth/account/'))
          .map((path) => `${name}: ${path}`)
          .filter((offender) => offender !== heldFactorsRead);
      });
    expect(offenders).toEqual([]);
  });

  it('every link kind has an opener once the handlers are loaded', () => {
    expect([...registeredLinkKinds()].sort()).toEqual([...linkTokenKinds].sort());
  });
});
