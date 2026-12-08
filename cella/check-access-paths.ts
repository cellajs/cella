import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

const repoRoot = join(import.meta.dirname, '..');
const label = 'access-change';
const policyTable = 'shared/config/permissions.gen.md';

/** A deleted test here counts as an access change: removing the test that proves a refusal hides a widened path. */
const testFolders = ['backend/tests/security/', 'backend/tests/integration/'];

const git = (...args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });

/** A path list in the checkout, or at a commit: a list the commit lacks reads as empty. */
const readList = (file: string, ref?: string): string => {
  if (!ref) return existsSync(join(repoRoot, file)) ? readFileSync(join(repoRoot, file), 'utf8') : '';
  return git('ls-tree', '--name-only', ref, '--', file).trim() ? git('show', `${ref}:${file}`) : '';
};

/** The patterns of a list: one per line, `#` starts a comment. */
const readPatterns = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.replace(/#.*/, '').trim())
    .filter(Boolean);

/** A pattern as a regex over a repo path: `**` matches across folders, `*` within one. */
const toRegex = (pattern: string): RegExp => {
  const source = pattern
    .split('**')
    .map((part) =>
      part
        .split('*')
        .map((text) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^/]*'),
    )
    .join('.*');
  return new RegExp(`^${source}$`);
};

const { values } = parseArgs({
  options: {
    base: { type: 'string' },
    head: { type: 'string' },
    // A JSON array of label names, as the event payload's `toJSON` gives them.
    labels: { type: 'string', default: '[]' },
  },
});
if (!values.base || !values.head) throw new Error('Pass --base <sha> and --head <sha>, and --labels with a JSON array of label names.');
const labels: unknown = JSON.parse(values.labels);
const labelled = Array.isArray(labels) && labels.includes(label);

// The lists of the checkout and of both sides: a pull request that drops a path from a list still matches it.
const patterns = [undefined, values.base, values.head]
  .flatMap((ref) => ['cella/access-paths.txt', 'cella/access-paths.app.txt'].flatMap((file) => readPatterns(readList(file, ref))))
  .map(toRegex);
// Renames split into a deletion and an addition: a test moved out of its folder counts as deleted.
const changes = git('diff', '--name-status', '--no-renames', `${values.base}...${values.head}`)
  .split('\n')
  .filter(Boolean)
  .map((line) => {
    const [status = '', path = ''] = line.split('\t');
    return { status, path };
  });
const matched = changes.filter(
  ({ status, path }) => patterns.some((pattern) => pattern.test(path)) || (status === 'D' && testFolders.some((folder) => path.startsWith(folder))),
);

const tableDiff = matched.length ? git('diff', `${values.base}...${values.head}`, '--', policyTable).trim() : '';
const summary = [
  '## Access paths',
  '',
  matched.length ? `${matched.length} changed files decide access:` : 'No changed file decides access.',
  ...(matched.length ? ['', ...matched.map(({ status, path }) => `- \`${status}\` \`${path}\``)] : []),
  ...(tableDiff ? ['', `The policy table (\`${policyTable}\`):`, '', '```diff', tableDiff, '```'] : []),
  ...(matched.length ? ['', labelled ? `The label \`${label}\` is set.` : `The label \`${label}\` is missing.`] : []),
  '',
].join('\n');

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
else console.info(summary);

if (matched.length && !labelled) {
  console.info(
    `::error::This pull request changes files that decide access. A person reads the change and sets the label \`${label}\`; an agent never sets it.`,
  );
  process.exit(1);
}
