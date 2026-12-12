// review status:unreviewed

import { describe, expect, it } from 'vitest';
import { shareLinkPath } from './share-link.ts';
import { nanoidTenant } from './utils/nanoid.ts';

const pattern = new RegExp(shareLinkPath);

describe('shareLinkPath', () => {
  it('matches a share link, with or without a label and a query, also typed in capitals', () => {
    const links = [
      '/4k2v9q7m1x0b',
      '/4k2v9q7m1x0b/a7',
      '/000000000000/t1',
      '/4k2v9q7m1x0b?utm=x',
      '/4k2v9q7m1x0b/a7?utm=x',
      '/4K2V9Q7M1X0B',
      '/4K2v9q7m1x0b/A7',
    ];
    for (const path of links) {
      expect(pattern.test(path), path).toBe(true);
    }
  });

  it("leaves the app's own pages and the API alone", () => {
    // The task page a preview sends a browser on to, an organization page, the API, pages and assets.
    const pages = [
      '/t/3f9c2d1e',
      `/${nanoidTenant()}/acme/project`,
      '/share/abc123/attachment',
      '/api/t/uesewi',
      '/about',
      '/features',
      '/assets/x',
      '/static/x',
    ];
    for (const path of pages) expect(pattern.test(path), path).toBe(false);
  });

  it('refuses a code of another length and a malformed label', () => {
    for (const path of [
      '/4k9qx2m',
      '/4k9qx2m/t42',
      '/4k2v9q7m1x0bx',
      '/4k2v9q7m1x0b/t0',
      '/4k2v9q7m1x0b/t042',
      '/4k2v9q7m1x0b/42',
      '/4k2v9q7m1x0b/t42/cover',
      '/4k2v9q7m1x0b/tt42',
    ]) {
      expect(pattern.test(path), path).toBe(false);
    }
  });
});
