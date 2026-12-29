// review:unreviewed

import { describe, expect, it } from 'vitest';
import { redactText, redactValues } from './redact.ts';

describe('redactText', () => {
  describe('secret path segments', () => {
    it('redacts the invoke-token bearer segment (bare path)', () => {
      expect(redactText('/auth/invoke-token/magic/super-secret-token')).toBe('/auth/invoke-token/magic/[REDACTED]');
    });

    it('redacts the token segment for every token type', () => {
      for (const type of ['magic', 'invitation']) {
        expect(redactText(`/auth/invoke-token/${type}/abc123`)).toBe(`/auth/invoke-token/${type}/[REDACTED]`);
      }
    });

    it('redacts the token segment inside a full URL and keeps the origin', () => {
      expect(redactText('https://api.example.com/auth/invoke-token/magic/tok_123')).toBe(
        'https://api.example.com/auth/invoke-token/magic/[REDACTED]',
      );
    });

    it('redacts the token segment behind a mount prefix, in any case, and keeps what follows', () => {
      expect(redactText('/api/auth/invoke-token/magic/tok_123?x=1')).toBe('/api/auth/invoke-token/magic/[REDACTED]?x=1');
      expect(redactText('/API/AUTH/INVOKE-TOKEN/MAGIC/tok_123')).toBe('/API/AUTH/INVOKE-TOKEN/MAGIC/[REDACTED]');
      expect(redactText('/auth/invoke-token//tok_123')).toBe('/auth/invoke-token//[REDACTED]');
    });

    it('redacts the code of a short link the edge sent on to /links, with or without its label', () => {
      expect(redactText('/api/links/4k2v9q7m1x0b/a7')).toBe('/api/links/[REDACTED]/a7');
      expect(redactText('https://api.example.com/links/4k2v9q7m1x0b?utm=x')).toBe('https://api.example.com/links/[REDACTED]?utm=x');
    });

    it('redacts the code of a short link and of the app page it opens', () => {
      expect(redactText('https://example.com/+4k2v9q7m1x0b9z/a7?utm=x')).toBe('https://example.com/+[REDACTED]/a7?utm=x');
      expect(redactText('GET /link/4k2v9q7m1x0b9z')).toBe('GET /link/[REDACTED]');
      expect(redactText('/@acme/organization/members')).toBe('/@acme/organization/members');
    });

    it('redacts the code in the fragment of the page a shared row opens to a visitor', () => {
      expect(redactText('https://example.com/share/attachment#code=4k2v9q7m1x0b9z')).toBe('https://example.com/share/attachment#code=[REDACTED]');
    });

    it('leaves the token-data path (id, not secret) untouched', () => {
      expect(redactText('/auth/token/invitation/some-token-id')).toBe('/auth/token/invitation/some-token-id');
    });
  });

  describe('sensitive query keys', () => {
    it('redacts OAuth code and state', () => {
      const redacted = redactText('/auth/sso/callback?code=authz_code_123&state=state_456');
      expect(redacted).toBe('/auth/sso/callback?code=[REDACTED]&state=[REDACTED]');
    });

    it('redacts an unsubscribe token in the query', () => {
      expect(redactText('/me/unsubscribe?token=unsub_secret')).toBe('/me/unsubscribe?token=[REDACTED]');
    });

    it('redacts provider and OIDC token query keys', () => {
      const redacted = redactText('/x?access_token=a1&id_token=b1&refresh_token=c1&code_verifier=d1&id_token_hint=e1&client_secret=f1');
      for (const secret of ['a1', 'b1', 'c1', 'd1', 'e1', 'f1']) expect(redacted).not.toContain(secret);
    });

    it("redacts OpenTelemetry's default keys: signed storage URL parameters", () => {
      const redacted = redactText(
        'https://bucket.s3.example.com/k?X-Amz-Credential=cred1&X-Amz-Signature=sig1&X-Amz-Security-Token=st1&X-Amz-Expires=900&AWSAccessKeyId=ak1&Signature=sig2&sig=sig3&X-Goog-Signature=sig4',
      );
      for (const secret of ['cred1', 'sig1', 'st1', 'ak1', 'sig2', 'sig3', 'sig4']) expect(redacted).not.toContain(secret);
      expect(redacted).toContain('X-Amz-Expires=900');
    });

    it('redacts the search words of a list: the privacy policy says reports leave out what a person types', () => {
      expect(redactText('/organizations/o1/attachments?q=tax%20return&limit=20')).toBe('/organizations/o1/attachments?q=[REDACTED]&limit=20');
    });

    it('redacts sensitive keys case-insensitively', () => {
      expect(redactText('/x?Token=abc')).toBe('/x?Token=[REDACTED]');
    });

    it('redacts a bare query string, with or without the leading question mark', () => {
      expect(redactText('token=abc&page=2')).toBe('token=[REDACTED]&page=2');
      expect(redactText('?page=2&state=xyz')).toBe('?page=2&state=[REDACTED]');
    });

    it('redacts a token carried in the fragment', () => {
      expect(redactText('/cb#access_token=abc&type=bearer')).toBe('/cb#access_token=[REDACTED]&type=bearer');
    });

    it('preserves non-sensitive query params, including keys that only end like a sensitive one', () => {
      expect(redactText('/entities?page=2&sort=name')).toBe('/entities?page=2&sort=name');
      expect(redactText('/x?xtoken=1&statecode=2')).toBe('/x?xtoken=1&statecode=2');
    });
  });

  describe('userinfo', () => {
    it('redacts the credentials part of a URL and keeps host and path', () => {
      expect(redactText('postgresql://app:hunter2@10.0.0.5:5432/db?sslmode=require')).toBe(
        'postgresql://[REDACTED]@10.0.0.5:5432/db?sslmode=require',
      );
      // Built at run time: a literal here reads as a leaked token to secret scanners.
      const githubToken = ['ghs', 'abc'].join('_');
      expect(redactText(`https://x-access-token:${githubToken}@github.com/o/r.git`)).toBe('https://[REDACTED]@github.com/o/r.git');
    });

    it('must not keep a password that holds a quote or a backslash, as plain text and inside JSON text', () => {
      const url = 'postgresql://app:hun"te\\r2@db/x';
      expect(redactText(url)).toBe('postgresql://[REDACTED]@db/x');
      expect(JSON.parse(redactText(JSON.stringify([url, 'a@b'])))).toEqual(['postgresql://[REDACTED]@db/x', 'a@b']);
    });

    it('leaves an at sign outside the authority alone', () => {
      expect(redactText('https://example.com/u?email=a@b.com')).toBe('https://example.com/u?email=a@b.com');
    });
  });

  describe('text that contains URLs', () => {
    it('redacts every URL in a message and keeps the words around it', () => {
      const message =
        'request to https://matrix.example/_matrix/client/v3/rooms/r/send?access_token=syt_secret failed, then /auth/invoke-token/magic/tok_1 404';
      expect(redactText(message)).toBe(
        'request to https://matrix.example/_matrix/client/v3/rooms/r/send?access_token=[REDACTED] failed, then /auth/invoke-token/magic/[REDACTED] 404',
      );
    });

    it('keeps JSON text valid, and the values beside a name that reads like a secret', () => {
      const organizations = (name: string) => [
        ['o1', name, [3]],
        ['o2', 'Other school', [40]],
      ];
      expect(JSON.parse(redactText(JSON.stringify(organizations('?q='))))).toEqual(organizations('?q=[REDACTED]'));
    });
  });

  describe('a URL inside a query value', () => {
    it('must not keep a link code via the sign-in redirect of a signed-out visitor', () => {
      expect(redactText('https://app.example/auth/authenticate?redirect=%2Flink%2F4k2v9q7m1x0b9z')).toBe(
        'https://app.example/auth/authenticate?redirect=%2Flink%2F%5BREDACTED%5D',
      );
    });

    it('must not keep a link code via an address cut off inside an escape', () => {
      expect(redactText('/auth/authenticate?redirect=%2Flink%2F4k2v9q7m1x0b9z%2')).toBe('/auth/authenticate?redirect=%2Flink%2F%5BREDACTED%5D');
    });

    it('must not keep a token via a URL encoded once or twice, and keeps the parameters around it', () => {
      const inner = 'https://idp.example/cb?token=nested_secret&next=1';
      const once = `/go?to=${encodeURIComponent(inner)}&page=2`;
      const twice = `/go?to=${encodeURIComponent(`/go?to=${encodeURIComponent(inner)}`)}&page=2`;

      for (const url of [once, twice]) {
        const output = redactText(url);
        expect(output).not.toContain('nested_secret');
        expect(output).toMatch(/&page=2$/);
        expect(decodeURIComponent(decodeURIComponent(output))).toContain('token=[REDACTED]&next=1');
      }
    });

    it('redacts whole a stretch encoded deeper than a URL in a URL in a URL', () => {
      let url = '/cb?token=deep_secret';
      for (let depth = 0; depth < 4; depth++) url = `/go?to=${encodeURIComponent(url)}`;
      expect(redactText(url)).not.toMatch(/deep|secret/);
    });

    it('leaves encoded text without a secret, and a percent sign of ordinary text, byte for byte', () => {
      for (const text of ['/x?name=J%C3%BCrgen%20M', "select 1 where name like '%ab%'", '100% of 50%25', '/x?next=%2Forganizations%2Fo1']) {
        expect(redactText(text)).toBe(text);
      }
    });
  });

  describe('a stack frame', () => {
    it('keeps the file and line of a frame in a folder a secret route shares its name with', () => {
      const frames = [
        '    at getLink (file:///app/backend/src/modules/links/links-handlers.ts:42:11)',
        '    at LinkPage (http://localhost:3000/src/modules/link/link-page.tsx:10:3)',
      ];
      for (const frame of frames) expect(redactText(frame)).toBe(frame);
    });

    it('must not keep a link code via a file extension or a full stop after it', () => {
      expect(redactText('GET /links/4k2v9q7m1x0b9z.json 404')).toBe('GET /links/[REDACTED] 404');
      expect(redactText('Open https://example.com/+4k2v9q7m1x0b9z.')).toBe('Open https://example.com/+[REDACTED]');
    });
  });

  describe('passthrough and edge cases', () => {
    it('returns ordinary paths unchanged', () => {
      expect(redactText('/organizations/123')).toBe('/organizations/123');
    });

    it('handles empty input', () => {
      expect(redactText('')).toBe('');
    });

    it('preserves a fragment', () => {
      expect(redactText('/x?token=secret#section')).toBe('/x?token=[REDACTED]#section');
      expect(redactText('/path#frag')).toBe('/path#frag');
    });
  });
});

describe('redactValues', () => {
  it('must not keep a secret via a string under any key or at any depth', () => {
    const line = {
      msg: 'exchange at https://idp.example/token?code=msg_secret failed',
      reason: 'GET /auth/invoke-token/magic/reason_secret',
      meta: { tried: ['postgresql://app:array_secret@db/x', 3], inner: { deep: { body: '/cb?state=deep_secret' } } },
      status: 502,
    };

    const text = JSON.stringify(redactValues(line));

    for (const secret of ['msg_secret', 'reason_secret', 'array_secret', 'deep_secret']) expect(text).not.toContain(secret);
    // Positive control: other values and the text around a secret survive.
    expect(line.status).toBe(502);
    expect(line.meta.tried).toEqual(['postgresql://[REDACTED]@db/x', 3]);
    expect(line.reason).toBe('GET /auth/invoke-token/magic/[REDACTED]');
  });

  it('must not keep the value under a secret key at any depth, whatever it holds', () => {
    const line = { token: 'root_secret', data: { user: { token: { value: 'object_secret' }, id: 'u1' }, rows: [{ token: 'row_secret' }] } };

    redactValues(line, new Set(['token']));

    expect(line).toEqual({ token: '[REDACTED]', data: { user: { token: '[REDACTED]', id: 'u1' }, rows: [{ token: '[REDACTED]' }] } });
  });

  it('reads a value that holds itself once, and leaves a class instance as it is', () => {
    const at = new Date(0);
    const event: Record<string, unknown> = { url: '/x?token=cycle_secret', at };
    event.self = event;

    expect(redactValues(event)).toMatchObject({ url: '/x?token=[REDACTED]', at });
  });

  it('throws on a value it cannot write: an unredacted string must not pass', () => {
    expect(() => redactValues(Object.freeze({ url: '/x?token=frozen_secret' }))).toThrow('Redaction cannot write "url"');
  });
});
