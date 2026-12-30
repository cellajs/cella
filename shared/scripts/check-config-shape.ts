// review:reviewed by:flipvanhaaren (2026-12-27, b5266eee)

import { execFileSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { config } from '../config/config.default.ts';
import { localDatabasePort } from '../src/local-database.ts';
import {
  applyLeaves,
  applyShapeEdits,
  appShapeLeaves,
  appShapePermissionsEdit,
  channelShapeEdits,
  channelShapeTable,
} from './write-template-config.ts';

const mode = process.argv[2];
if (mode !== 'template' && mode !== 'app' && mode !== 'channels') {
  console.error('Usage: check-config-shape.ts <template|app|channels> [--tests] [vitest options]');
  process.exit(1);
}
const vitestOptions = process.argv.slice(3).filter((arg) => arg !== '--tests');

/** Read before the swap: a changed slug or port makes compose start a second test database container. */
const { slug } = config;
const testDatabaseEnv = { ...process.env, DATABASE_TEST_PORT: String(localDatabasePort('test')) };

const repoRoot = join(import.meta.dirname, '..', '..');
const configDir = join(repoRoot, 'shared/config');
const templatePath = join(configDir, 'config.template.ts');
/** Ignored by git: the spec the SDK is generated from. */
const specPath = join(repoRoot, 'backend/openapi.cache.json');
const tablePath = join(repoRoot, channelShapeTable.file);
const drizzleDir = join(repoRoot, 'backend/drizzle');
/** What `pnpm sdk` writes: the SDK, and the module lists that take in the channel shape's table. */
const generatedPaths = ['sdk/gen', ...globSync('backend/src/**/*.gen.ts', { cwd: repoRoot })];

const run = (command: string, args: string[]) => execFileSync(command, args, { cwd: repoRoot, env: testDatabaseEnv, stdio: 'inherit' });

/** Runs before the swap and without `testDatabaseEnv`, whose `DATABASE_TEST_PORT` makes `docker:test` start nothing. */
const startTestDatabase = () => execFileSync('pnpm', ['docker:test'], { cwd: repoRoot, stdio: 'inherit' });

if (!existsSync(templatePath)) {
  console.info('No shared/config/config.template.ts: this app checks with its own config.');
  process.exit(0);
}

let failed = false;

/** The migration of the app shape's channel; its folder is removed after the run. */
const shapeMigrationName = 'shape_channel';

if (mode === 'template') checkTemplateShape();
else if (mode === 'app') checkAppShape();
else checkChannelShape();

/** Typechecks the repo with a new app's config; `--tests` also runs `suites`. */
function checkTemplateShape() {
  const suites = ['tests/sign-in', 'tests/connections.test.ts', 'tests/sso-federation-client.test.ts'];
  withRestoredPaths(['shared/config', ...generatedPaths], () => {
    const spec = existsSync(specPath) ? readFileSync(specPath) : null;

    try {
      if (process.argv.includes('--tests')) startTestDatabase();
      // The scaffolder's two tokens, with values the config builder accepts.
      const template = readFileSync(templatePath, 'utf8').replaceAll('__project_name__', 'Template Check').replaceAll('__project_slug__', slug);
      writeFileSync(join(configDir, 'config.default.ts'), template);

      run('pnpm', ['sdk']);
      run('pnpm', ['ts']);
      if (process.argv.includes('--tests')) {
        run('pnpm', ['--filter', 'backend', 'exec', 'cross-env', 'TEST_SUITE=core', 'vitest', 'run', ...suites, ...vitestOptions]);
      }
    } catch (error) {
      failed = true;
      // A failed command has printed its own output; any other error is printed here.
      if (!(error instanceof Error && 'status' in error)) console.error(error);
    } finally {
      if (spec) writeFileSync(specPath, spec);
      else rmSync(specPath, { force: true });
    }
  });
}

/** Restores `paths` from git after `run`, even on a throw or interrupt; rejects paths with uncommitted changes. */
function withRestoredPaths(paths: string[], run: () => void): void {
  const git = (args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  if (git(['status', '--porcelain', '--', ...paths]).trim()) {
    console.error(`Commit the changes under ${paths.join(' and ')} first: the check restores them from git.`);
    process.exit(1);
  }
  // With a handler set, an interrupt ends the running command and its error reaches the `finally` below.
  const interrupted = () => process.exit(130);
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);
  try {
    run();
  } finally {
    git(['checkout', '--', ...paths]);
    process.off('SIGINT', interrupted);
    process.off('SIGTERM', interrupted);
  }
}

/**
 * Runs the core suites on an app-shaped config with the template removed, since an app has none. On a database of the
 * caller's own (a CI job's, or the one `DATABASE_TEST_PORT` points at) the shape also has a channel below the
 * organization: its migration would stay in the test database every checkout shares.
 */
function checkAppShape() {
  const ownDatabase = Boolean(process.env.CI || process.env.DATABASE_TEST_PORT);
  const edits = ownDatabase ? channelShapeEdits.map((edit) => ({ ...edit, to: edit.toInSuites ?? edit.to })) : [];
  if (!ownDatabase) console.info('Without a channel below the organization: set `DATABASE_TEST_PORT` to a database of your own to add it.');
  withRestoredPaths(
    ownDatabase ? ['shared/config', ...edits.map(({ file }) => file), 'backend/drizzle', ...generatedPaths] : ['shared/config'],
    () => {
      startTestDatabase();
      const defaultPath = join(configDir, 'config.default.ts');
      writeFileSync(defaultPath, applyLeaves(readFileSync(defaultPath, 'utf8'), appShapeLeaves, 'config.default.ts'));
      rmSync(templatePath);
      const permissionsPath = join(configDir, appShapePermissionsEdit.file);
      const permissions = readFileSync(permissionsPath, 'utf8');
      if (!permissions.includes(appShapePermissionsEdit.from)) {
        throw new Error(`${appShapePermissionsEdit.file} no longer holds \`${appShapePermissionsEdit.from}\`: adjust write-template-config.ts.`);
      }
      writeFileSync(permissionsPath, permissions.replace(appShapePermissionsEdit.from, appShapePermissionsEdit.to));
      const spec = existsSync(specPath) ? readFileSync(specPath) : null;
      if (ownDatabase) writeChannelShape(edits);
      // The shape's channel has no module: the tests that ask every channel type for its update route or its files stay out.
      const channelOptions = ownDatabase ? ['--testNamePattern', '^(?!.*(must update every channel type|entity module shape))'] : [];
      try {
        if (ownDatabase) {
          run('pnpm', ['sdk']);
          run('pnpm', ['generate', '--name', shapeMigrationName]);
        }
        run('pnpm', ['exec', 'cross-env', 'TEST_SUITE=core', 'vitest', 'run', '--silent=passed-only', ...channelOptions, ...vitestOptions]);
      } catch {
        // The command has printed its failures.
        failed = true;
      } finally {
        if (ownDatabase) {
          rmSync(dirname(tablePath), { recursive: true, force: true });
          for (const folder of readdirSync(drizzleDir))
            if (folder.endsWith(`_${shapeMigrationName}`)) rmSync(join(drizzleDir, folder), { recursive: true });
          if (spec) writeFileSync(specPath, spec);
          else rmSync(specPath, { force: true });
        }
      }
    },
  );
}

/** Writes the channel shape's files: its edits, read from the working tree, and its table. */
function writeChannelShape(edits: typeof channelShapeEdits) {
  const files = applyShapeEdits(edits, (file) => readFileSync(join(repoRoot, file), 'utf8'));
  for (const [file, source] of files) writeFileSync(join(repoRoot, file), source);
  mkdirSync(dirname(tablePath), { recursive: true });
  writeFileSync(tablePath, channelShapeTable.source);
}

/** Typechecks the repo with a channel below the organization that holds every attachment, as most apps have. */
function checkChannelShape() {
  withRestoredPaths([...channelShapeEdits.map(({ file }) => file), ...generatedPaths], () => {
    const spec = existsSync(specPath) ? readFileSync(specPath) : null;
    try {
      writeChannelShape(channelShapeEdits);
      run('pnpm', ['sdk']);
      run('pnpm', ['ts']);
    } catch (error) {
      failed = true;
      if (!(error instanceof Error && 'status' in error)) console.error(error);
    } finally {
      rmSync(dirname(tablePath), { recursive: true, force: true });
      if (spec) writeFileSync(specPath, spec);
      else rmSync(specPath, { force: true });
    }
  });
  // The typecheck wrote the locale types with the shape's keys.
  run('pnpm', ['locales:types']);
}

if (failed && mode === 'template') {
  console.error('\nThe repo does not typecheck or pass as a new app: see the output above. Usual cause: code that reads a');
  console.error('sign-in method or a federation the template config leaves out. Ask `isAuthMethodEnabled` for a method.');
  process.exit(1);
}
if (failed && mode === 'channels') {
  console.error('\nThe repo does not typecheck with a channel below the organization: see the output above. Usual cause: code typed');
  console.error('for the organization as the only channel, such as an id column key built at runtime or a union of channel tables.');
  process.exit(1);
}
if (failed) {
  console.error('\nA suite passes on the template config and fails on an app-shaped one: see the output above. Usual cause: a');
  console.error('test that reads `appConfig` or the policy matrix and assumes the value the template ships. State the value');
  console.error('the test needs (`assumeNoArrangements`, `assumeMemberAttachmentPolicy`, a `beforeEach` that sets the feature).');
  process.exit(1);
}
const passed = {
  template: 'The repo typechecks as a new app.',
  app: 'The core suites pass with an app-shaped config.',
  channels: 'The repo typechecks with a channel below the organization.',
} satisfies Record<typeof mode, string>;
console.info(`\n${passed[mode]}`);
