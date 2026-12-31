// review:reviewed by:flipvanhaaren (2026-12-12, 542cf1c3)

// Offline checks on a testbed with its service worker; SKILL.md holds the matrix and the usage.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { issueSession, loadPlaywright, signOut } from '@cellajs/cli/drive';
import { caretToEnd, exactText, rowByName } from '../two-tab-sync-test/driver-lib.mjs';

const outDir = process.env.OUT_DIR ?? process.cwd();
const shotsDir = join(outDir, 'shots');
mkdirSync(shotsDir, { recursive: true });

const email = process.env.EMAIL ?? 'agent-test@cellajs.com';
const orgPath = process.env.ORG_PATH;
if (!orgPath) throw new Error('ORG_PATH=@<orgSlug>: an organization the user administers, with attachments');
const attachmentsPath = `/${orgPath}/organization/attachments`;
// The cold and nouser checks reopen the last page: never /account, whose security data a cold boot never holds.
const pagePaths = (process.env.PAGES ?? `/home,/account,${attachmentsPath}`).split(',');
const allChecks = ['reload', 'detect', 'cold', 'nouser', 'auth', 'description'];
const chosenChecks = process.env.ONLY ? process.env.ONLY.split(',') : allChecks;

const common = JSON.parse(readFileSync('shared/locales/en/common.json', 'utf8'));
const errors = JSON.parse(readFileSync('shared/locales/en/error.json', 'utf8'));
const noConnection = errors.network_error;
/** The first words of the parked-edits notice that follow its entity name. */
const parkedNotice = common['unsaveable_replaced.text'].split('{{name}}')[1].trim().slice(0, 30);

const { chromium } = await loadPlaywright();
const session = issueSession(email, { hours: 2 });
const baseUrl = session.frontendUrl;

const asserts = [];
const evidence = [];
const t0 = Date.now();
const log = (kind, detail) => {
  evidence.push({ ms: Date.now() - t0, kind, detail });
  console.log(`+${String(Date.now() - t0).padStart(6)}ms ${kind}: ${JSON.stringify(detail).slice(0, 300)}`);
};
const check = (what, ok, detail, page) => {
  asserts.push({ what, ok });
  log(ok ? 'PASS' : 'FAIL', { what, ...detail });
  if (!ok && page) for (const line of recent.get(page) ?? []) console.log(`    ${line}`);
};

const browser = await chromium.launch();

/** A signed-in browser, its service worker in control and the cache stored: what a returning user's device holds. */
async function device({ warm = pagePaths } = {}) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
  await context.addCookies([session.cookie]);
  const page = await context.newPage();
  watch(page);
  for (const path of warm) {
    await page.goto(baseUrl + path, { waitUntil: 'domcontentloaded' });
    await settledPage(page, 20_000);
    // Waits for the page's reads and the next persister write: a page load would cut the write and lose those reads.
    await page.waitForTimeout(2500);
  }
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 });
  // The persister writes once a second; the wait lets the last page's reads reach the store.
  await page.waitForTimeout(2500);
  return { context, page };
}

const recent = new WeakMap();
function watch(page) {
  const lines = [];
  recent.set(page, lines);
  const keep = (line) => {
    lines.push(`+${Date.now() - t0}ms ${line.slice(0, 200)}`);
    if (lines.length > 25) lines.shift();
  };
  page.on('console', (message) => keep(`${message.type()} ${message.text()}`));
  page.on('pageerror', (error) => keep(`pageerror ${error.message}`));
  page.on('requestfailed', (request) => keep(`failed ${request.url().replace(baseUrl, '')} ${request.failure()?.errorText}`));
}

/** `offline` is flight mode; any other mode leaves the network up with the API and the relay never responding. */
async function cut(context, mode) {
  if (mode === 'offline') return context.setOffline(true);
  await context.route('**/api/**', () => {});
  await context.routeWebSocket(/\/yjs\//, () => {});
}
async function restore(context, mode) {
  if (mode === 'offline') return context.setOffline(false);
  await context.unrouteAll({ behavior: 'ignoreErrors' });
}

/** Content counts only once the router is idle: before its spinner shows, a loading page holds the layout's text. */
const view = (page) =>
  page
    .evaluate((noConnection) => {
      const text = document.body.textContent;
      const main = document.querySelector('main');
      const idle = (self.__TSR_ROUTER__?.state.status ?? 'idle') === 'idle';
      const spinnerOnly = !!document.querySelector('.animate-spin') && (main?.textContent.trim().length ?? text.trim().length) === 0;
      const filled = main ? main.textContent.trim().length > 0 : text.trim().length > 40;
      return { path: location.pathname, error: text.includes(noConnection), spinnerOnly, content: idle && !spinnerOnly && filled };
    }, noConnection)
    .catch(() => ({ path: '?', error: false, spinnerOnly: true, content: false }));

async function settledPage(page, budgetMs) {
  const started = Date.now();
  let seen = await view(page);
  while (Date.now() - started < budgetMs && !seen.error && !seen.content) {
    await page.waitForTimeout(200);
    seen = await view(page);
  }
  return { ...seen, ms: Date.now() - started };
}

async function experiment(name, run) {
  if (!chosenChecks.includes(name)) return;
  log('experiment', name);
  try {
    await run();
  } catch (error) {
    check(`${name} ran to the end`, false, { error: String(error).slice(0, 300) });
  }
}

const shot = (page, name) => page.screenshot({ path: join(shotsDir, `${name}.png`) }).catch(() => {});

// Pages opened before reload from the device with no notice; an unreachable API takes until the probe gives up.
await experiment('reload', async () => {
  for (const mode of ['offline', 'unreachable']) {
    const { context, page } = await device();
    await cut(context, mode);
    for (const path of pagePaths) {
      await page.goto(baseUrl + path, { waitUntil: 'commit' });
      const seen = await settledPage(page, mode === 'offline' ? 5000 : 15_000);
      // A page opened before stays where it is: a redirect home means its route could not read what the device holds.
      check(`reload ${mode}: ${path} renders from the device`, seen.content && !seen.error && seen.path === path, seen, page);
      await shot(page, `reload-${mode}${path.replaceAll('/', '_')}`);
    }
    await context.close();
  }
});

// The API stops responding while the network stays up: the app counts as offline within a probe, not three.
await experiment('detect', async () => {
  const { context, page } = await device({ warm: [pagePaths[0]] });
  await cut(context, 'unreachable');
  const started = Date.now();
  const offline = page.waitForEvent('console', { predicate: (m) => m.text().includes('[Offline] Network: offline'), timeout: 30_000 });
  await page.reload({ waitUntil: 'commit' });
  await offline.catch(() => null);
  const ms = Date.now() - started;
  check('an API that never responds counts as offline within 10s', ms < 10_000, { ms });
  await context.close();
});

/** Empties the stored query cache, as the first boot of a release with another cache version does. */
const dropStoredQueries = (page) =>
  page.evaluate(async () => {
    // The per-user database is named `<slug>:<user id>`, for the user the user store holds.
    const userKey = Object.keys(localStorage).find((key) => key.endsWith('-user'));
    const userId = JSON.parse(localStorage.getItem(userKey) ?? '{}').state?.user?.id;
    const name = (await indexedDB.databases()).map((db) => db.name).find((n) => userId && n?.endsWith(`:${userId}`));
    if (!name) throw new Error(`no database for the stored user ${userId}`);
    const db = await new Promise((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
    });
    await new Promise((resolve) => {
      const tx = db.transaction(['queries'], 'readwrite');
      tx.objectStore('queries').clear();
      tx.oncomplete = resolve;
    });
    db.close();
  });

/** Clears the stored user and keeps the last one: the state a lost session leaves the browser in. */
const dropStoredUser = (page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.endsWith('-user'));
    const stored = JSON.parse(localStorage.getItem(key));
    stored.state.user = null;
    localStorage.setItem(key, JSON.stringify(stored));
  });

/** A fresh tab on the same device: a reload would write the old page's memory back over the edited storage. */
async function reopen(context, page, path) {
  const next = await context.newPage();
  watch(next);
  await page.close();
  await next.goto(baseUrl + path, { waitUntil: 'commit' });
  return next;
}

/** The notice gives way to the page without a reload. */
async function opensByItself(page) {
  const started = Date.now();
  let back = await view(page);
  while (Date.now() - started < 10_000 && (back.error || !back.content)) {
    await page.waitForTimeout(200);
    back = await view(page);
  }
  return { ...back, ms: Date.now() - started };
}

// Nothing cached, offline: home renders from the device, never the network-error notice for a menu read. A page new to the
// device keeps its address and shows the notice inside the app, then opens by itself.
await experiment('cold', async () => {
  for (const mode of ['offline', 'unreachable']) {
    const { context, page } = await device();
    await cut(context, mode);
    await dropStoredQueries(page);
    const budgetMs = mode === 'offline' ? 5000 : 20_000;
    const home = await reopen(context, page, '/home');
    const seenHome = await settledPage(home, budgetMs);
    check(`cold boot ${mode}: home renders, no notice`, seenHome.content && !seenHome.error, seenHome, home);

    const next = await reopen(context, home, pagePaths.at(-1));
    const seen = await settledPage(next, budgetMs);
    const inApp = (await next.locator('#app-content .error-notice').count()) > 0;
    check(
      `cold boot ${mode}: a page new to the device shows the notice in the app`,
      seen.error && inApp && seen.path === pagePaths.at(-1),
      { ...seen, inApp },
      next,
    );
    await shot(next, `cold-${mode}`);
    await restore(context, mode);
    const back = await opensByItself(next);
    check('… and opens by itself once back online', back.content && !back.error && back.path === pagePaths.at(-1), back, next);
    await context.close();
  }
});

// No stored user, offline: the notice shows, and the page loads by itself once back online.
await experiment('nouser', async () => {
  const { context, page } = await device();
  await cut(context, 'offline');
  await dropStoredUser(page);
  const next = await reopen(context, page, pagePaths.at(-1));
  const seen = await settledPage(next, 5000);
  check('no stored user, offline: the network-error notice', seen.error, seen, next);
  await restore(context, 'offline');
  const back = await opensByItself(next);
  check('… and the page loads by itself once back online', back.content && !back.error, back, next);
  await context.close();
});

async function landsOn(page, prefix, budgetMs = 10_000) {
  const started = Date.now();
  let path = new URL(page.url()).pathname;
  while (Date.now() - started < budgetMs && !path.startsWith(prefix)) {
    await page.waitForTimeout(200);
    path = new URL(page.url()).pathname;
  }
  return path;
}

// With a session, the sign-in page goes where sign-in leads, offline too, or once back online with no stored user.
await experiment('auth', async () => {
  const { context, page } = await device({ warm: [pagePaths[0]] });
  await page.goto(`${baseUrl}/auth/authenticate`, { waitUntil: 'commit' });
  /** A failed check says where the page ended and prints its last console lines. */
  const lands = async (what, prefix) => {
    const landed = await landsOn(page, prefix);
    check(what, landed.startsWith(prefix), { landed }, page);
  };
  await lands('signed in: /auth/authenticate leaves for home', '/home');
  await page.goto(`${baseUrl}/auth/authenticate?redirect=${encodeURIComponent('/account')}`, { waitUntil: 'commit' });
  await lands('signed in: /auth/authenticate follows its redirect', '/account');
  await cut(context, 'offline');
  await page.goto(`${baseUrl}/auth/authenticate`, { waitUntil: 'commit' });
  await lands('signed in, offline: /auth/authenticate leaves for home', '/home');
  await dropStoredUser(page);
  const next = await reopen(context, page, '/auth/authenticate');
  await next.waitForTimeout(2000);
  check('no stored user, offline: the sign-in page stays', new URL(next.url()).pathname.startsWith('/auth/authenticate'));
  await restore(context, 'offline');
  check('… and leaves once back online, the session being valid', (await landsOn(next, '/home', 15_000)).startsWith('/home'), {}, next);
  await context.close();
});

/** Opens a row's description sheet through its table cell. */
async function openDescription(page, name) {
  await rowByName(page, name).first().waitFor({ timeout: 30_000 });
  const headers = await page.locator('[role="columnheader"]').allTextContents();
  const column = headers.findIndex((header) => exactText(common.description).test(header.trim()));
  if (column < 0) throw new Error(`no description column in ${JSON.stringify(headers)}`);
  await rowByName(page, name).first().locator('[role="gridcell"][aria-colindex]').nth(column).click();
  const sheet = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: exactText(name) }) })
    .last();
  await sheet.waitFor({ timeout: 15_000 });
  const editor = sheet.locator('.bn-editor[contenteditable="true"]').first();
  await editor.waitFor({ timeout: 20_000 });
  await page.waitForTimeout(500);
  return editor;
}

// An offline edit of a document edited elsewhere and never opened here reaches the server with no parked-edits notice.
await experiment('description', async () => {
  const other = await device({ warm: [attachmentsPath] });
  const ids = { organization: null, entity: null };
  other.page.on('request', (request) => {
    const [, organization] = request.url().match(/\/organizations\/([0-9a-f-]{36})\//) ?? [];
    ids.organization ??= organization ?? null;
  });
  other.page.on('websocket', (socket) => {
    if (socket.url().includes('/yjs/')) ids.entity = new URL(socket.url()).pathname.split('/').pop();
  });
  await other.page.reload({ waitUntil: 'domcontentloaded' });
  const name = process.env.ROW ?? (await other.page.locator('.dg-row span.truncate.font-medium').first().textContent());
  const editor = await openDescription(other.page, name);
  await caretToEnd(other.page, editor);
  await other.page.keyboard.type(` online-${Date.now() % 100000}`, { delay: 20 });
  await other.page.keyboard.press('Escape');
  await other.page.waitForTimeout(3000);
  await other.context.close();
  if (!ids.organization || !ids.entity) throw new Error(`no ids read off the page: ${JSON.stringify(ids)}`);
  const row = `${baseUrl}/api/organizations/${ids.organization}/attachments/${ids.entity}`;

  const { context, page } = await device({ warm: [attachmentsPath] });
  await cut(context, 'offline');
  await page.reload({ waitUntil: 'commit' });
  const offline = `offline-${Date.now() % 100000}`;
  const offlineEditor = await openDescription(page, name);
  await caretToEnd(page, offlineEditor);
  await page.keyboard.type(` ${offline}`, { delay: 20 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1500);
  await restore(context, 'offline');

  const started = Date.now();
  let saved = false;
  while (!saved && Date.now() - started < 30_000) {
    await page.waitForTimeout(1000);
    const response = await page.request.get(row, { headers: { origin: baseUrl } }).catch(() => null);
    const body = response ? await response.text() : '';
    saved = !!response?.ok() && body.includes(offline);
    if (!saved) log('server row', { status: response?.status() ?? null, body: body.slice(0, 160) });
  }
  const toasts = (await page.locator('[data-slot="toast"]').allTextContents()).join(' | ');
  check('offline edit of a row edited elsewhere reaches the server', saved, { ms: Date.now() - started, row: name });
  check('… with no parked-edits notice', !toasts.includes(parkedNotice), { toasts: toasts.slice(0, 200) });
  await shot(page, 'description');
  await context.close();
});

await browser.close();
await signOut(session);
writeFileSync(join(outDir, 'offline-evidence.json'), JSON.stringify({ asserts, evidence }, null, 2));
const failed = asserts.filter((a) => !a.ok);
console.log(
  `\n${asserts.length - failed.length}/${asserts.length} passed${failed.length ? `; failed: ${failed.map((a) => a.what).join('; ')}` : ''}`,
);
process.exit(failed.length ? 1 : 0);
