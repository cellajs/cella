// review:unreviewed

import { describe, expect, it } from 'vitest';
import { redactUrl } from './redact-url.ts';

describe('redactUrl', () => {
  describe('secret path segments', () => {
    it('redacts the invoke-token bearer segment (bare path)', () => {
      expect(redactUrl('/auth/invoke-token/magic/super-secret-token')).toBe('/auth/invoke-token/magic/[REDACTED]');
    });

    it('redacts the token segment for every token type', () => {
      for (const type of ['magic', 'invitation']) {
        expect(redactUrl(`/auth/invoke-token/${type}/abc123`)).toBe(`/auth/invoke-token/${type}/[REDACTED]`);
      }
    });

    it('redacts the token segment inside a full URL and keeps the origin', () => {
      expect(redactUrl('https://api.example.com/auth/invoke-token/magic/tok_123')).toBe('https://api.example.com/auth/invoke-token/magic/[REDACTED]');
    });

    it('redacts the token segment behind a mount prefix, in any case, and keeps what follows', () => {
      expect(redactUrl('/api/auth/invoke-token/magic/tok_123?x=1')).toBe('/api/auth/invoke-token/magic/[REDACTED]?x=1');
      expect(redactUrl('/API/AUTH/INVOKE-TOKEN/MAGIC/tok_123')).toBe('/API/AUTH/INVOKE-TOKEN/MAGIC/[REDACTED]');
      expect(redactUrl('/auth/invoke-token//tok_123')).toBe('/auth/invoke-token//[REDACTED]');
    });

    it('redacts the code of a short link the edge sent on to /links, with or without its label', () => {
      expect(redactUrl('/api/links/4k2v9q7m1x0b/a7')).toBe('/api/links/[REDACTED]/a7');
      expect(redactUrl('https://api.example.com/links/4k2v9q7m1x0b?utm=x')).toBe('https://api.example.com/links/[REDACTED]?utm=x');
    });

    it('redacts the code of a short link and of the app page it opens', () => {
      expect(redactUrl('https://example.com/+4k2v9q7m1x0b9z/a7?utm=x')).toBe('https://example.com/+[REDACTED]/a7?utm=x');
      expect(redactUrl('GET /link/4k2v9q7m1x0b9z')).toBe('GET /link/[REDACTED]');
      expect(redactUrl('/@acme/organization/members')).toBe('/@acme/organization/members');
    });

    it('redacts the code in the fragment of the page a shared row opens to a visitor', () => {
      expect(redactUrl('https://example.com/share/attachment#code=4k2v9q7m1x0b9z')).toBe('https://example.com/share/attachment#code=[REDACTED]');
    });

    it('leaves the token-data path (id, not secret) untouched', () => {
      expect(redactUrl('/auth/token/invitation/some-token-id')).toBe('/auth/token/invitation/some-token-id');
    });
  });

  describe('sensitive query keys', () => {
    it('redacts OAuth code and state', () => {
      const redacted = redactUrl('/auth/sso/callback?code=authz_code_123&state=state_456');
      expect(redacted).toBe('/auth/sso/callback?code=[REDACTED]&state=[REDACTED]');
    });

    it('redacts an unsubscribe token in the query', () => {
      expect(redactUrl('/me/unsubscribe?token=unsub_secret')).toBe('/me/unsubscribe?token=[REDACTED]');
    });

    it('redacts provider and OIDC token query keys', () => {
      const redacted = redactUrl('/x?access_token=a1&id_token=b1&refresh_token=c1&code_verifier=d1&id_token_hint=e1&client_secret=f1');
      for (const secret of ['a1', 'b1', 'c1', 'd1', 'e1', 'f1']) expect(redacted).not.toContain(secret);
    });

    it("redacts OpenTelemetry's default keys: signed storage URL parameters", () => {
      const redacted = redactUrl(
        'https://bucket.s3.example.com/k?X-Amz-Credential=cred1&X-Amz-Signature=sig1&X-Amz-Security-Token=st1&X-Amz-Expires=900&AWSAccessKeyId=ak1&Signature=sig2&sig=sig3&X-Goog-Signature=sig4',
      );
      for (const secret of ['cred1', 'sig1', 'st1', 'ak1', 'sig2', 'sig3', 'sig4']) expect(redacted).not.toContain(secret);
      expect(redacted).toContain('X-Amz-Expires=900');
    });

    it('redacts the search words of a list: the privacy policy says reports leave out what a person types', () => {
      expect(redactUrl('/organizations/o1/attachments?q=tax%20return&limit=20')).toBe('/organizations/o1/attachments?q=[REDACTED]&limit=20');
    });

    it('redacts sensitive keys case-insensitively', () => {
      expect(redactUrl('/x?Token=abc')).toBe('/x?Token=[REDACTED]');
    });

    it('redacts a bare query string, with or without the leading question mark', () => {
      expect(redactUrl('token=abc&page=2')).toBe('token=[REDACTED]&page=2');
      expect(redactUrl('?page=2&state=xyz')).toBe('?page=2&state=[REDACTED]');
    });

    it('redacts a token carried in the fragment', () => {
      expect(redactUrl('/cb#access_token=abc&type=bearer')).toBe('/cb#access_token=[REDACTED]&type=bearer');
    });

    it('preserves non-sensitive query params, including keys that only end like a sensitive one', () => {
      expect(redactUrl('/entities?page=2&sort=name')).toBe('/entities?page=2&sort=name');
      expect(redactUrl('/x?xtoken=1&statecode=2')).toBe('/x?xtoken=1&statecode=2');
    });
  });

  describe('userinfo', () => {
    it('redacts the credentials part of a URL and keeps host and path', () => {
      expect(redactUrl('postgresql://app:hunter2@10.0.0.5:5432/db?sslmode=require')).toBe('postgresql://[REDACTED]@10.0.0.5:5432/db?sslmode=require');
      // Built at run time: a literal here reads as a leaked token to secret scanners.
      const githubToken = ['ghs', 'abc'].join('_');
      expect(redactUrl(`https://x-access-token:${githubToken}@github.com/o/r.git`)).toBe('https://[REDACTED]@github.com/o/r.git');
    });

    it('leaves an at sign outside the authority alone', () => {
      expect(redactUrl('https://example.com/u?email=a@b.com')).toBe('https://example.com/u?email=a@b.com');
    });
  });

  describe('text that contains URLs', () => {
    it('redacts every URL in a message and keeps the words around it', () => {
      const message =
        'request to https://matrix.example/_matrix/client/v3/rooms/r/send?access_token=syt_secret failed, then /auth/invoke-token/magic/tok_1 404';
      expect(redactUrl(message)).toBe(
        'request to https://matrix.example/_matrix/client/v3/rooms/r/send?access_token=[REDACTED] failed, then /auth/invoke-token/magic/[REDACTED] 404',
      );
    });
  });

  describe('passthrough and edge cases', () => {
    it('returns ordinary paths unchanged', () => {
      expect(redactUrl('/organizations/123')).toBe('/organizations/123');
    });

    it('handles empty input', () => {
      expect(redactUrl('')).toBe('');
    });

    it('preserves a fragment', () => {
      expect(redactUrl('/x?token=secret#section')).toBe('/x?token=[REDACTED]#section');
      expect(redactUrl('/path#frag')).toBe('/path#frag');
    });
  });
});
