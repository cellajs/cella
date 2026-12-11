// review status:unreviewed

import { execSync } from 'node:child_process';
import net from 'node:net';
import process from 'node:process';
import { storybookPort } from '../../shared/src/tool-ports.ts';

const port = storybookPort();

/** Runs at test startup, not in postinstall, which ignored install scripts and supply-chain scanners would skip. */
function ensurePlaywrightBrowsers() {
  try {
    execSync('playwright install chromium chromium-headless-shell', { stdio: 'inherit' });
  } catch {
    console.warn('[storybook] Could not verify Playwright browsers. Run `pnpm --filter frontend exec playwright install` if browser tests fail.');
  }
}

ensurePlaywrightBrowsers();

function isPortInUse(p: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (inUse: boolean) => {
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(500);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(p, host);
  });
}

const inUse = await isPortInUse(port);
if (inUse) {
  // Reuse an existing server so test commands can share a manually started Storybook.
  console.log(`[storybook] Port ${port} already in use: reusing existing Storybook server.`);
  process.exit(0);
}

execSync(`cross-env STORYBOOK=true storybook dev -p ${port} --quiet --no-open`, {
  stdio: 'inherit',
  env: { ...process.env, STORYBOOK: 'true' },
});
