// review status:unreviewed

import { describe, expect, it, vi } from 'vitest';

// The presigner signs locally (HMAC): fake keys produce a real URL offline.
vi.mock('#/env', () => ({ env: { S3_ACCESS_KEY_ID: 'test-access-key', S3_ACCESS_KEY_SECRET: 'test-secret' } }));
// Unmocked: `resetModules` keeps a mocked module, and the 503 test below would reuse the client the first tests cached.
vi.unmock('#/lib/object-storage');

const { getSignedUrlFromKey } = await import('./signed-url');

const bucket = { bucketName: 'private-bucket', filename: null };

describe('getSignedUrlFromKey', () => {
  it('signs private keys with the default 2h expiry', async () => {
    const url = await getSignedUrlFromKey('org/attachments/original/a.jpg', { ...bucket, contentType: 'image/jpeg' });

    const parsed = new URL(url);
    expect(parsed.pathname).toContain('org/attachments/original/a.jpg');
    expect(parsed.searchParams.get('X-Amz-Signature')).toBeTruthy();
    // Pin the default so a regression to an enormous expiry fails here.
    expect(parsed.searchParams.get('X-Amz-Expires')).toBe('7200');
  });

  it('must force a download for a non-media attachment and pin the served type', async () => {
    const served = async (contentType: string | null) => {
      const { searchParams } = new URL(await getSignedUrlFromKey('org/user/a.html', { ...bucket, contentType }));
      return { disposition: searchParams.get('response-content-disposition'), type: searchParams.get('response-content-type') };
    };
    const download = { disposition: 'attachment', type: 'application/octet-stream' };

    // An uploaded page, an SVG and an XML type in a media family open nowhere as a document.
    for (const contentType of ['text/html', 'application/xhtml+xml', 'image/svg+xml', 'video/x+xml', 'text/html; charset=utf-8', null]) {
      expect(await served(contentType), String(contentType)).toEqual(download);
    }
    // HTML bytes under a declared `image/png` are served as an image, never with the type stored at upload.
    expect(await served('image/png')).toEqual({ disposition: 'inline', type: 'image/png' });
    for (const contentType of ['image/webp', 'video/mp4', 'audio/mpeg', 'application/pdf']) {
      expect(await served(contentType), contentType).toEqual({ disposition: 'inline', type: contentType });
    }
  });

  it('must not let a filename add a parameter to Content-Disposition, and keeps a name ASCII cannot hold in filename*', async () => {
    const disposition = async (filename: string) =>
      new URL(await getSignedUrlFromKey('org/user/a.pdf', { ...bucket, contentType: 'application/pdf', filename })).searchParams.get(
        'response-content-disposition',
      );

    expect(await disposition('report.pdf')).toBe('inline; filename="report.pdf"');
    // A quote, a backslash, a line break or a percent sign never reaches the quoted form, which keeps one parameter.
    expect(await disposition('x.pdf"; filename="page.html')).toBe(
      `inline; filename="x.pdf_; filename=_page.html"; filename*=UTF-8''x.pdf%22%3B%20filename%3D%22page.html`,
    );
    expect(await disposition('a\r\nSet-Cookie: s=1.pdf')).toBe(
      `inline; filename="a__Set-Cookie: s=1.pdf"; filename*=UTF-8''a%0D%0ASet-Cookie%3A%20s%3D1.pdf`,
    );
    expect(await disposition("Ünïcode (1)'s 100%.pdf")).toBe(
      `inline; filename="_n_code (1)'s 100_.pdf"; filename*=UTF-8''%C3%9Cn%C3%AFcode%20%281%29%27s%20100%25.pdf`,
    );
  });

  it('must not sign a blob: key, a local blob URL included', async () => {
    for (const key of ['blob:http://localhost:3000/0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c', 'blob:/../org/contract.pdf']) {
      await expect(getSignedUrlFromKey(key, { ...bucket, contentType: 'application/pdf' }), key).rejects.toMatchObject({
        status: 500,
        type: 'server_error',
      });
    }
  });

  // Runs last: it swaps the env mock for the whole module registry.
  it('rejects with a typed 503 when credentials are absent', async () => {
    vi.resetModules();
    vi.doMock('#/env', () => ({ env: { S3_ACCESS_KEY_ID: '', S3_ACCESS_KEY_SECRET: '' } }));
    const { getSignedUrlFromKey: signUnconfigured } = await import('./signed-url');

    await expect(signUnconfigured('key.png', { ...bucket, contentType: 'image/png' })).rejects.toMatchObject({ status: 503, type: 'server_error' });
  });
});
