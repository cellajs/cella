// review:unreviewed

import { createLogger } from 'shared/telemetry/pino';
import { describe, expect, it } from 'vitest';
import { backendRedactPaths } from '#/lib/pino';

const censor = '[REDACTED]';

/** The app's loggers stay silent under test: this one is built the same way and writes to memory. */
const collectLog = (obj: object): Record<string, unknown> => {
  const lines: string[] = [];
  const logger = createLogger({
    level: 'info',
    redactPaths: backendRedactPaths,
    destination: { write: (line: string) => lines.push(line) },
  });
  logger.info(obj);
  return JSON.parse(lines[0]!) as Record<string, unknown>;
};

describe('backend log redaction paths', () => {
  it('censors secret columns and transport keys at the root and one level deep, and nothing else', () => {
    const logged = collectLog({
      msg: 'sso callback',
      token: 'super-secret-token',
      meta: { secret: 'y', credentialId: 'z' },
      key: { id: 'k1', hash: 'sha256', privateJwk: '{}' },
      // The websocket close code, a provider name and ids stay readable.
      code: 1006,
      provider: 'surfconext',
      userId: 'u1',
    });

    expect(logged.token).toBe(censor);
    expect(logged.meta).toEqual({ secret: censor, credentialId: censor });
    expect(logged.key).toEqual({ id: 'k1', hash: censor, privateJwk: censor });
    expect(logged).toMatchObject({ code: 1006, provider: 'surfconext', userId: 'u1' });
  });

  it('redacts the auth headers of a logged request', () => {
    const logged = collectLog({
      msg: 'req',
      req: { headers: { authorization: 'Bearer sk_live', cookie: 'app-session=abc', 'user-agent': 'ua' } },
    });
    const headers = (logged.req as { headers: Record<string, unknown> }).headers;

    expect(headers.authorization).toBe(censor);
    expect(headers.cookie).toBe(censor);
    expect(headers['user-agent']).toBe('ua');
  });
});
