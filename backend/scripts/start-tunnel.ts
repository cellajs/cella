// review status:unreviewed

import { spawn, spawnSync } from 'node:child_process';
import pc from 'picocolors';
import { appConfig } from 'shared';
import { frontendDevPort } from 'shared/tool-ports';
import { env } from '../src/env';

const startTimeoutMs = 20_000;

/**
 * Exposes the Vite dev server through ngrok: the stack shares one public origin and its cookies stay first-party.
 * @returns The public URL, or `null` when the tunnel is unconfigured, the CLI is missing or ngrok fails to connect.
 */
const startTunnel = async (): Promise<string | null> => {
  if (!env.TUNNEL_AUTH_TOKEN) return null;
  if (spawnSync('ngrok', ['version'], { stdio: 'ignore' }).error) {
    console.warn(pc.yellow('Tunnel skipped: the ngrok CLI is not installed (brew install ngrok, or https://ngrok.com/download)'));
    return null;
  }

  // The public tunnel domain carries no port.
  const port = frontendDevPort();
  const domain = new URL(appConfig.frontendUrl).hostname;
  // The token goes in as a flag: older CLIs prefer a token in their own config over NGROK_AUTHTOKEN.
  const args = ['http', String(port), `--domain=${domain}`, `--authtoken=${env.TUNNEL_AUTH_TOKEN}`, '--log=stdout', '--log-format=json'];
  const tunnel = spawn('ngrok', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  process.on('exit', () => tunnel.kill());

  return new Promise((resolve) => {
    let settled = false;
    const settle = (url: string | null, reason?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // A failed tunnel is not fatal in development: the stack goes on without a tunnel.
      if (!url) console.warn(pc.red('Tunnel connection failed'), reason);
      resolve(url);
    };
    const timer = setTimeout(() => settle(null, `no tunnel after ${startTimeoutMs / 1000} s`), startTimeoutMs);
    let lastError: string | undefined;
    tunnel.on('exit', (code) => settle(null, lastError ?? `ngrok exited with code ${code}`));

    let pending = '';
    tunnel.stdout.setEncoding('utf8');
    tunnel.stdout.on('data', (chunk: string) => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        try {
          const record = JSON.parse(line) as { msg?: string; url?: string; err?: string; lvl?: string };
          if (record.msg === 'started tunnel' && record.url) settle(record.url);
          else if (record.err && (record.lvl === 'eror' || record.lvl === 'crit')) lastError = record.err.trim();
        } catch {
          // The usage text ngrok prints after a failed start is plain text.
        }
      }
    });
  });
};

export { startTunnel };
