// review:unreviewed

import { describe, expect, it } from 'vitest';
import { linkCodePathname, shortLinkPath } from './short-link.ts';

const pattern = new RegExp(shortLinkPath);

describe('shortLinkPath', () => {
  it('matches a short link, with or without a label and a query, also typed in capitals', () => {
    const links = [
      '/+4k2v9q7m1x0b3z',
      '/+4k2v9q7m1x0b3z/a7',
      '/+00000000000000/t1',
      '/+4k2v9q7m1x0b3z?utm=x',
      '/+4k2v9q7m1x0b3z/a7?utm=x',
      '/+4K2V9Q7M1X0B3Z',
      '/+4K2v9q7m1x0b3z/A7',
    ];
    for (const path of links) {
      expect(pattern.test(path), path).toBe(true);
    }
  });

  it("leaves a bare code, organizations, the app's own pages and the API alone", () => {
    // A link code without its `+`, organization pages, the API, pages and assets.
    const pages = [
      '/4k2v9q7m1x0b3z',
      '/4k2v9q7m1x0b3z/a7',
      '/@acme/organization',
      '/@4k2v9q7m1x0b3z',
      '/share/abc123/attachment',
      '/link/4k2v9q7m1x0b3z',
      '/api/links/+4k2v9q7m1x0b3z',
      '/about',
      '/assets/x',
    ];
    for (const path of pages) expect(pattern.test(path), path).toBe(false);
  });

  it('refuses a code of another length, one that starts with a letter and a malformed label', () => {
    for (const path of [
      '/+4k9qx2m',
      '/+4k2v9q7m1x',
      '/+4k2v9q7m1x0b',
      '/+4k2v9q7m1x0b3',
      '/+4k2v9q7m1x0b3zx',
      '/+k4k2v9q7m1x0b3',
      '/++4k2v9q7m1x0b3z',
      '/+4k2v9q7m1x0b3z/t0',
      '/+4k2v9q7m1x0b3z/t042',
      '/+4k2v9q7m1x0b3z/42',
      '/+4k2v9q7m1x0b3z/t42/cover',
      '/+4k2v9q7m1x0b3z/tt42',
    ]) {
      expect(pattern.test(path), path).toBe(false);
    }
  });
});

describe('linkCodePathname', () => {
  const pathname = new RegExp(linkCodePathname);

  it('names the link code of a short link', () => {
    expect(pathname.exec('/+4k2v9q7m1x0b3z')?.[1]).toBe('4k2v9q7m1x0b3z');
    expect(pathname.exec('/+4K2V9Q7M1X0B3Z/a7')?.[1]).toBe('4K2V9Q7M1X0B3Z');
    for (const path of ['/4k2v9q7m1x0b3z', '/+4k2v9q7m1x', '/+4k2v9q7m1x0b', '/link/4k2v9q7m1x0b3z', '/+4k2v9q7m1x0b3z/a7/cover']) {
      expect(pathname.test(path), path).toBe(false);
    }
  });
});
