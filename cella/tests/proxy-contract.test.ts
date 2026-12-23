// review:unreviewed

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { engineAssetsDir } from '@cellajs/cli/infra/contract';
import { servicePaths } from 'shared';
import { shortLinkPath } from 'shared/short-link';
import { escapeRegExp } from 'shared/utils/escape-regexp';
import { describe, expect, it } from 'vitest';

const caddyfile = readFileSync(resolve(engineAssetsDir, 'caddy/Caddyfile'), 'utf-8');

describe("the engine's proxy and the app's paths", () => {
  it('points the RFC 8414 and RFC 9728 root locations at the paths the services publish, on this origin only', () => {
    // Without this route the static bucket returns 404 and clients looking up standard discovery paths fail.
    const pattern = new RegExp(caddyfile.match(/@oauthMetadata\s+path_regexp\s+oauthMetadata\s+(\S+)/)?.[1] ?? '$^');
    expect(pattern.exec(`/.well-known/oauth-authorization-server${servicePaths.oauth}`)?.slice(1)).toEqual([
      'oauth-authorization-server',
      servicePaths.oauth,
    ]);
    const resource = `${servicePaths.mcp}/tenants/t/organizations/o/mcp`;
    expect(pattern.exec(`/.well-known/oauth-protected-resource${resource}`)?.slice(1)).toEqual(['oauth-protected-resource', resource]);
    // A redirect to `//host` or `/\host` would send the client to another origin.
    for (const path of ['/.well-known/oauth-protected-resource//evil.example', '/.well-known/oauth-protected-resource/\\evil.example']) {
      expect(pattern.test(path), path).toBe(false);
    }
    // Handles with named matchers run in the order written: `@oauthMetadata` before the bucket's `/.well-known/*`.
    expect(caddyfile.indexOf('handle @oauthMetadata')).toBeLessThan(caddyfile.indexOf('handle @wellKnown'));
  });

  it("redirects a short link to its page under the API's links, with the pattern the service worker and Vite use", () => {
    // With a drifted copy, the service worker or Vite lets through links that production serves as the SPA shell.
    expect(caddyfile.match(/@shortLink\s+path_regexp\s+(\S+)/)?.[1]).toBe(shortLinkPath);
    expect(caddyfile).toMatch(new RegExp(`handle @shortLink \\{\\s*\\n\\s*redir \\* ${servicePaths.backend}/links\\{uri\\}\\s*\\n`));
    expect(caddyfile.indexOf('handle @shortLink')).toBeLessThan(caddyfile.indexOf('handle @root'));
  });

  it('leaves a path that starts with `/@`, an organization, to the fallback that serves the app shell', () => {
    // Caddy's `path` compares without case and its `*` takes any characters; `path_regexp` may name itself before its pattern.
    const glob = (pattern: string) => new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`, 'i');
    const patternsOf = (kind: string, args: string) => {
      const tokens = args.trim().split(/\s+/);
      return kind === 'path' ? tokens.map(glob) : tokens.slice(-1).map((pattern) => new RegExp(pattern));
    };
    const matchers = new Map<string, RegExp[]>();
    for (const [, name, kind, args] of caddyfile.matchAll(/^\s*(@\w+)\s+(path|path_regexp)\s+(.+)$/gm)) {
      matchers.set(name, patternsOf(kind, args));
    }
    for (const [, name, body] of caddyfile.matchAll(/^\s*(@\w+)\s*\{([^}]*)\}/gm)) {
      matchers.set(
        name,
        [...body.matchAll(/^\s*(path|path_regexp)\s+(.+)$/gm)].flatMap(([, kind, args]) => patternsOf(kind, args)),
      );
    }

    const handles = [...caddyfile.matchAll(/^\s*handle\s+(\S+)\s*\{/gm)].map(([, matcher]) => matcher);
    expect(handles).toContain('@shortLink');
    for (const matcher of handles) {
      const patterns = matcher.startsWith('@') ? (matchers.get(matcher) ?? []) : [glob(matcher)];
      // A handle whose matcher states no path could take any path.
      expect(patterns.length, matcher).toBeGreaterThan(0);
      for (const path of ['/@acme', '/@acme/organization']) {
        for (const pattern of patterns) expect(pattern.test(path), `${matcher} ${pattern} ${path}`).toBe(false);
      }
    }
    expect(caddyfile).toMatch(/^\s*handle\s*\{/m);
  });
});
