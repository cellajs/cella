// review:reviewed by:flipvanhaaren (2026-12-12, 5ae5c1fa)

// Boot smoke for a checkout or a new app: starts the dev stack, signs in as the seeded admin and opens the first pages.
// Usage, from the app's repo root: [START='pnpm dev'] [EMAIL=<admin email>] [OUT_DIR=<dir>] node <cella>/cella/skills/verify/smoke-driver.mjs
// START= (empty) attaches to a stack that already answers at the app's URLs.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { parseEnv } from 'node:util';

// No `@cellajs/cli/drive`: create-cella's nightly runs this from an uninstalled clone, on apps whose CLI may lack it.
const { chromium } = createRequire(join(process.cwd(), 'frontend/package.json'))('playwright');

/** A two-hour session; the mint prints the cookie and a curl line holding this checkout's API URL. */
function mintSession(email) {
  const minted = spawnSync('pnpm', ['--silent', '--filter', 'backend', 'session:mint', email, '2'], { encoding: 'utf8' });
  const cookieMatch = /^([\w-]+-session-v\d+)=(\S+)$/m.exec(minted.stdout);
  const apiMatch = /^curl (\S+)\/me /m.exec(minted.stdout);
  if (!cookieMatch || !apiMatch) throw new Error(`Could not mint a session for ${email}:\n${minted.stdout}\n${minted.stderr}`);
  const base = new URL(apiMatch[1]).origin;
  return { base, api: apiMatch[1], cookie: { name: cookieMatch[1], value: cookieMatch[2], url: base, httpOnly: true, sameSite: 'Strict' } };
}

const outDir = process.env.OUT_DIR ?? join(tmpdir(), 'cella-smoke');
mkdirSync(join(outDir, 'shots'), { recursive: true });
const startCommand = process.env.START ?? 'pnpm dev';
const fileEnv = parseEnv(readFileSync('.env', 'utf8'));
const email = process.env.EMAIL ?? fileEnv.ADMIN_EMAIL;
if (!email) throw new Error('No admin email: set EMAIL, or ADMIN_EMAIL in .env.');
const bootMs = 5 * 60_000;
// The first signed-in page of a dev server compiles most of the app on demand
const pageMs = 120_000;
// The sign-in routes refuse a user agent that names a headless browser
const browserUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const t0 = Date.now();
const evidence = [];
const checks = [];
const log = (kind, detail) => {
  const entry = { ms: Date.now() - t0, kind, detail };
  evidence.push(entry);
  console.log(`+${String(entry.ms).padStart(6)}ms ${kind}: ${JSON.stringify(detail).slice(0, 400)}`);
};
const check = (what, ok, detail = {}) => {
  checks.push({ what, ok, ...detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${Object.keys(detail).length ? ` ${JSON.stringify(detail).slice(0, 400)}` : ''}`);
  return ok;
};
const fail = (message) => {
  throw new Error(message);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const answers = (url, accept) =>
  fetch(url).then(
    (response) => accept(response.status),
    () => false,
  );

// The session is a database row: the mint needs no running stack, and its output names the API URL.
const session = mintSession(email);
const { base, api } = session;
log('target', { base, api, email: email, start: startCommand || '(attached)' });
// Every service is a path under the app origin; a backend on its own port means a config from create-cella < 0.3.8
if (!check('the API is a path under the app origin', new URL(api).pathname !== '/', { api })) {
  writeFileSync(join(outDir, 'evidence.json'), JSON.stringify({ checks, evidence }, null, 2));
  process.exit(1);
}

let stack = null;
const logPath = join(outDir, 'dev-stack.log');
const stop = () => {
  // The stack runs in its own process group: the API, its services and the frontend server go down together
  if (!stack?.pid) return;
  try {
    process.kill(-stack.pid, 'SIGTERM');
  } catch {
    // It already exited
  }
};
process.on('SIGINT', () => {
  stop();
  process.exit(130);
});

// The Quickstart's sign-in for a new app, which a minted session skips: the magic link the backend prints.
const signInWithPrintedLink = async () => {
  const context = await browser.newContext({ userAgent: browserUserAgent, serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.goto(`${base}/auth/authenticate`, { waitUntil: 'domcontentloaded' });
  const emailInput = page.locator('input[type=email], input[name=email]').first();
  await emailInput.waitFor({ timeout: pageMs });
  await emailInput.fill(email);

  // For a browser the app has not seen, the email step sends the magic link at once
  const logStart = statSync(logPath).size;
  const [sent] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith('/auth/send-magic-link'), { timeout: pageMs }),
    emailInput.press('Enter'),
  ]);
  // Repeated runs on one database reach the limit on links per address, which says nothing about the sign-in
  if (sent.status() === 429) {
    log('skipped', 'the magic link sign-in: this address reached its limit on links');
    await context.close();
    return;
  }

  let link = null;
  const linkDeadline = Date.now() + 15_000;
  while (!link && Date.now() < linkDeadline) {
    link = /\[magic-link\] \S+ (\S+)/.exec(readFileSync(logPath).subarray(logStart).toString())?.[1];
    if (!link) await sleep(500);
  }
  if (!link) fail(`The backend printed no magic link after ${sent.status()} from /auth/send-magic-link: see ${logPath}`);

  await page.goto(link, { waitUntil: 'domcontentloaded' });
  const landed = new URL(page.url());
  // An admin with MFA on, as `.env` can seed it, is asked for a second factor this driver holds none of
  if (landed.pathname === '/auth/mfa') {
    log('skipped', 'the magic link sign-in: the admin signs in with MFA');
    await context.close();
    return;
  }
  const me = await page.request.get(`${api}/me`);
  check('the seeded admin signs in with the magic link the backend prints', !landed.pathname.startsWith('/auth') && me.ok(), {
    landed: landed.pathname,
    error: landed.searchParams.get('error'),
    me: me.status(),
  });
  await page.request.post(`${api}/auth/sign-out`, { headers: { 'content-type': 'application/json' } });
  await context.close();
};

let browser = null;
try {
  if (startCommand) {
    if (await answers(base, (status) => status < 500)) fail(`Something already answers at ${base}. Stop it, or run with START= to smoke that stack.`);
    const [command, ...args] = startCommand.split(/\s+/);
    const out = openSync(logPath, 'w');
    stack = spawn(command, args, { detached: true, stdio: ['ignore', out, out] });
    log('stack', { command: startCommand, pid: stack.pid, log: logPath });
  }

  const deadline = Date.now() + bootMs;
  while (!((await answers(base, (status) => status < 500)) && (await answers(`${api}/health`, (status) => status < 300)))) {
    if (stack && stack.exitCode !== null) fail(`The stack stopped while starting (exit ${stack.exitCode}): see ${logPath}`);
    if (Date.now() > deadline) fail(`Nothing answered at ${base} and ${api}/health within ${bootMs / 60_000} minutes: see ${logPath}`);
    await sleep(2000);
  }
  check('the frontend and the API answer', true, { base, api, ms: Date.now() - t0 });

  // The API reports the grade CDC gives itself; below healthy, no change reaches another tab.
  const cdcDeadline = Date.now() + 60_000;
  let cdc = null;
  while (Date.now() < cdcDeadline) {
    cdc = await fetch(`${api}/health?depth=full`).then(
      async (response) => (await response.json()).components?.cdc ?? null,
      () => null,
    );
    if (cdc?.status === 'healthy') break;
    await sleep(2000);
  }
  check('CDC is connected and reads the replication stream', cdc?.status === 'healthy', {
    status: cdc?.status ?? 'no answer',
    reason: cdc?.reason,
  });

  const cookie = `${session.cookie.name}=${session.cookie.value}`;
  const call = async (path, init) => {
    const headers = init ? { cookie, 'content-type': 'application/json' } : { cookie };
    const response = await fetch(`${api}${path}`, { method: init?.method, headers, body: init && JSON.stringify(init.body) });
    if (!response.ok) fail(`${init?.method ?? 'GET'} ${path} answered ${response.status}`);
    return response.json();
  };
  const { user } = await call('/me');
  check('the seeded admin signs in', Boolean(user?.id), { email: user?.email ?? email });

  const [{ results: organizations }, { results: memberships }] = await Promise.all([
    call('/tenants/-/organizations?maxPageSize=50'),
    call('/me/memberships?maxPageSize=1000'),
  ]);
  check('the seed created organizations', organizations.length > 0, { count: organizations.length });
  const [administered] = memberships
    .filter((membership) => membership.channelType === 'organization' && membership.role === 'admin' && !membership.hidden)
    .sort((a, b) => a.displayOrder - b.displayOrder);
  const organization = organizations.find(({ id }) => id === administered?.channelId) ?? organizations[0];

  browser = await chromium.launch();
  // A stack this driver did not start leaves no log to read the link from
  if (startCommand) await signInWithPrintedLink();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
  await context.addCookies([session.cookie]);
  const page = await context.newPage();
  const pageErrors = [];
  const apiFailures = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText;
    // A navigation cancels what the page it leaves had open, such as the stream
    if (request.url().startsWith(api) && failure !== 'net::ERR_ABORTED') apiFailures.push({ url: request.url(), failure });
  });
  page.on('response', (response) => {
    if (response.url().startsWith(api) && response.status() >= 500) apiFailures.push({ url: response.url(), status: response.status() });
  });

  const open = async (path) => {
    await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').first().waitFor({ timeout: pageMs });
    return new URL(page.url()).pathname;
  };
  const shot = (name) => page.screenshot({ path: join(outDir, 'shots', `${name}.png`) });
  const landed = await open('/home');
  await shot('home');
  check('the home page renders', landed === '/home', { landed });

  if (organization) {
    const orgPath = `/${organization.tenantId}/${organization.slug}`;
    await open(`${orgPath}/organization/attachments`);
    const rows = page.locator('.dg-row');
    await rows
      .first()
      .waitFor({ timeout: 60_000 })
      .catch(() => {});
    const count = await rows.count();
    await shot('attachments');
    check('the attachments table shows seeded rows', count > 0, { organization: organization.slug, count });
  }

  check('no page errors', pageErrors.length === 0, { errors: pageErrors.slice(0, 5) });
  check('no failed API requests', apiFailures.length === 0, { failures: apiFailures.slice(0, 5) });
} catch (error) {
  check(error instanceof Error ? error.message : String(error), false);
} finally {
  await browser?.close();
  // A JSON content type passes the CSRF check without an Origin header
  const headers = { cookie: `${session.cookie.name}=${session.cookie.value}`, 'content-type': 'application/json' };
  await fetch(`${api}/auth/sign-out`, { method: 'POST', headers }).catch(() => {});
  stop();
  writeFileSync(join(outDir, 'evidence.json'), JSON.stringify({ checks, evidence }, null, 2));
  const failed = checks.filter((entry) => !entry.ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} checks passed. Evidence: ${outDir}`);
  process.exitCode = failed ? 1 : 0;
}
