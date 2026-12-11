// review status:unreviewed

import { describe, expect, it } from 'vitest';
import { isOriginIn, otherHost } from './url-origin.ts';

const cdn = 'https://files.example.test';

describe('isOriginIn', () => {
  it('accepts a URL on an allowed origin (positive control)', () => {
    expect(isOriginIn(`${cdn}/avatars/a.png`, [cdn])).toBe(true);
    expect(isOriginIn(`${cdn}/`, ['https://other.example.test', cdn])).toBe(true);
    expect(isOriginIn('https://FILES.example.test/a.png', [cdn])).toBe(true);
  });

  it('must not trust another host via a userinfo prefix', () => {
    expect(isOriginIn(`${cdn}@evil.example/a.png`, [cdn])).toBe(false);
    expect(isOriginIn(`${cdn}:pass@evil.example/a.png`, [cdn])).toBe(false);
  });

  it('must not trust an allowed host that carries userinfo', () => {
    expect(isOriginIn('https://user@files.example.test/a.png', [cdn])).toBe(false);
    expect(isOriginIn('https://user:pass@files.example.test/a.png', [cdn])).toBe(false);
  });

  it('must not trust another host via a subdomain or a shared prefix', () => {
    expect(isOriginIn(`${cdn}.evil.example/a.png`, [cdn])).toBe(false);
    expect(isOriginIn(`${cdn}evil.example/a.png`, [cdn])).toBe(false);
  });

  it('must not trust another port or scheme on the allowed host', () => {
    expect(isOriginIn(`${cdn}:8443/a.png`, [cdn])).toBe(false);
    expect(isOriginIn('http://files.example.test/a.png', [cdn])).toBe(false);
    expect(isOriginIn('ftp://files.example.test/a.png', [cdn])).toBe(false);
  });

  it('accepts http only for an allowed origin that is itself http', () => {
    expect(isOriginIn('http://localhost:3000/a.png', ['http://localhost:3000'])).toBe(true);
    expect(isOriginIn('https://localhost:3000/a.png', ['http://localhost:3000'])).toBe(false);
  });

  it('refuses unparseable, relative and non-http input', () => {
    expect(isOriginIn('', [cdn])).toBe(false);
    expect(isOriginIn('/a.png', [cdn])).toBe(false);
    expect(isOriginIn('//files.example.test/a.png', [cdn])).toBe(false);
    expect(isOriginIn('javascript:alert(1)', [cdn])).toBe(false);
    // Opaque origins serialize as "null" on both sides; they never count as a match.
    expect(isOriginIn('data:text/html,x', ['data:text/html,y'])).toBe(false);
    expect(isOriginIn('custom://files/a.png', ['custom://files'])).toBe(false);
  });

  it('skips allowed origins that do not parse', () => {
    expect(isOriginIn(`${cdn}/a.png`, ['', 'not a url'])).toBe(false);
    expect(isOriginIn(`${cdn}/a.png`, ['not a url', cdn])).toBe(true);
  });
});

// A copy builds a media block's export in the page: a picture from another host tells that host who copied.
describe('otherHost', () => {
  // biome-ignore format: one case a line reads as a table
  it.each([
    ['an absolute address', 'https://evil.example/pixel.png', 'evil.example'],
    ['http', 'http://evil.example/pixel.png', 'evil.example'],
    ['a protocol-relative one', '//evil.example/pixel.png', 'evil.example'],
    ['capitals and spaces around it', '  HTTPS://Evil.Example/pixel.png ', 'evil.example'],
    ['backslashes for slashes', '\\\\evil.example\\pixel.png', 'evil.example'],
    ['a backslash after the first slash', '/\\evil.example/pixel.png', 'evil.example'],
    ['a tab inside the scheme', 'ht\ttps://evil.example/pixel.png', 'evil.example'],
    ['a port', 'https://evil.example:8443/pixel.png', 'evil.example:8443'],
    ['the allowed origin as userinfo', `${cdn}@evil.example/pixel.png`, 'evil.example'],
    ['a subdomain sharing its prefix', `${cdn}.evil.example/pixel.png`, 'files.example.test.evil.example'],
    ['the allowed origin itself', `${cdn}/avatars/a.png`, undefined],
    ['an attachment id', '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c', undefined],
    ['a storage key', '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b/user/photo.webp', undefined],
    ['a path on this origin', '/photo.png', undefined],
    ['a data address', 'data:image/png;base64,iVBORw0KGgo=', undefined],
    ['a blob address', 'blob:https://evil.example/0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c', undefined],
    ['a file on this computer', 'file:///C:/Users/ana/clip_image002.png', undefined],
    ["an email's part", 'cid:ii_lq1a2b3c0', undefined],
    ['a script', 'javascript:alert(1)', undefined],
    ['nothing', '', undefined],
  ])('names the host a browser fetches %s from', (_name, url, host) => {
    expect(otherHost(url, [cdn])).toBe(host);
  });
});
