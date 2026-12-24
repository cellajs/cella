// review:unreviewed

import { appConfig } from 'shared';
import type { MediaRefContext } from 'shared/documents/media-ref';
import { findRejectedMediaBlocks } from 'shared/documents/validate-block-media-urls';
import { describe, expect, it } from 'vitest';
import { requireBlockMediaUrls } from '#/utils/validate-block-media';

const organizationId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const otherOrganizationId = '0199a1b2-c3d4-7e5f-8a6b-000000000000';
const ctx = { organizationId };
const ownKey = `${organizationId}/0199a1b2-c3d4-7e5f-8a6b-111111111111/image.webp`;
const attachmentId = '0199a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2c';

const makeBlocks = (...blocks: Record<string, unknown>[]) => JSON.stringify(blocks);

const rejectedUrls = (blocksJson: string, context: MediaRefContext = ctx) =>
  findRejectedMediaBlocks(JSON.parse(blocksJson) as unknown[], context).map(({ url }) => url);

const image = (url: unknown) => ({ id: '1', type: 'image', props: { url, caption: '', width: 512 }, content: [], children: [] });

const video = (url: string) => ({ id: '2', type: 'video', props: { url, caption: '' }, content: [], children: [] });

const paragraph = (text: string) => ({
  id: '3',
  type: 'paragraph',
  props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
  content: [{ type: 'text', text, styles: {} }],
  children: [],
});

const linkParagraph = (href: string) => ({
  id: '4',
  type: 'paragraph',
  props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' },
  content: [{ type: 'link', content: 'click here', href }],
  children: [],
});

const nestedBlock = (parentType: string, child: Record<string, unknown>) => ({
  id: '5',
  type: parentType,
  props: { textColor: 'default' },
  content: [],
  children: [child],
});

describe('media references of a stored document', () => {
  describe('valid cases', () => {
    it('passes blocks without media and an empty document', () => {
      expect(rejectedUrls(makeBlocks(paragraph('Hello world')))).toEqual([]);
      expect(rejectedUrls('[]')).toEqual([]);
    });

    it('passes an attachment id and a key under the own organization (positive control)', () => {
      const blocks = makeBlocks(image(attachmentId), image(ownKey), image(`/${ownKey}`), video(attachmentId));
      expect(rejectedUrls(blocks)).toEqual([]);
    });

    it('passes a media block that holds no file yet', () => {
      expect(rejectedUrls(makeBlocks(image('')))).toEqual([]);
      expect(rejectedUrls(makeBlocks({ id: '1', type: 'image', props: {}, children: [] }))).toEqual([]);
    });

    it('leaves inline links alone: only media blocks load their reference', () => {
      expect(rejectedUrls(makeBlocks(linkParagraph('https://evil.example/phishing')))).toEqual([]);
    });
  });

  describe('invalid cases', () => {
    it('must not load media from another host via a URL that starts like the CDN', () => {
      const cdn = appConfig.s3.publicCDNUrl;
      const bypasses = [`${cdn}@evil.example/pixel.png`, `${cdn}.evil.example/pixel.png`];
      expect(rejectedUrls(makeBlocks(...bypasses.map(image)))).toEqual(bypasses);
    });

    it('must not load media from another host via a protocol-relative or backslash reference', () => {
      const bypasses = ['//evil.example/pixel.png', '\\\\evil.example\\pixel.png'];
      expect(rejectedUrls(makeBlocks(...bypasses.map(image)))).toEqual(bypasses);
    });

    it('must not load media via any absolute URL, the former allowlist and the own CDN included', () => {
      const urls = [
        'https://www.youtube.com/watch?v=abc123',
        'https://i.imgur.com/abc123.png',
        `${appConfig.s3.publicCDNUrl}/${ownKey}`,
        'https://evil.example/tracking-pixel.png',
      ];
      expect(rejectedUrls(makeBlocks(...urls.map(image)))).toEqual(urls);
    });

    it("must not read another organization's object via its key or a path out of the own prefix", () => {
      const foreignKey = `${otherOrganizationId}/user/contract.png`;
      const keys = [
        foreignKey,
        `${organizationId}/../${foreignKey}`,
        `${organizationId}/%2e%2e/${foreignKey}`,
        `${organizationId}/..%2f..%2f${foreignKey}`,
      ];
      expect(rejectedUrls(makeBlocks(...keys.map(image)))).toEqual(keys);
    });

    it('must not trust a key checked without the document organization', () => {
      expect(rejectedUrls(makeBlocks(image(ownKey)), {})).toEqual([ownKey]);
    });

    it('must not pass a URL via a non-string reference a renderer would coerce', () => {
      expect(rejectedUrls(makeBlocks(image(['https://evil.example/pixel.png'])))).toEqual(['["https://evil.example/pixel.png"]']);
    });

    it('rejects nested media blocks and reports every rejected reference', () => {
      const blocks = makeBlocks(image(ownKey), nestedBlock('paragraph', image('https://external.example/sneaky.png')), video('x'));
      expect(rejectedUrls(blocks)).toEqual(['https://external.example/sneaky.png', 'x']);
    });

    it('must not hide a media block in a table cell', () => {
      const otherKey = `${otherOrganizationId}/0199a1b2-c3d4-7e5f-8a6b-111111111111/image.webp`;
      const cell = (block: Record<string, unknown>) => ({ type: 'blockTableCell', content: [block] });
      const table = {
        id: '6',
        type: 'blockTable',
        content: { type: 'blockTableContent', rows: [{ cells: [cell(image(otherKey)), cell(video('x'))] }] },
      };
      expect(rejectedUrls(makeBlocks(table))).toEqual([otherKey, 'x']);
    });

    it('rejects a document that is malformed or no block list', () => {
      for (const json of ['not valid json {{{', '{"type": "not-an-array"}']) {
        expect(() => requireBlockMediaUrls(json, organizationId, 'organization', 'welcomeText'), json).toThrow();
      }
    });

    it('must not hide a media block under a node whose type is not a string', () => {
      const hidden = '//evil.example/pixel.png';
      for (const type of [123, null, ['image']]) {
        const blocks = makeBlocks({ id: '6', type, props: {}, children: [image(hidden)] });
        expect(rejectedUrls(blocks), JSON.stringify(type)).toEqual([hidden]);
      }
      const untyped = makeBlocks({ id: '6', props: {}, children: [image(hidden)] });
      expect(rejectedUrls(untyped)).toEqual([hidden]);
    });

    it('must not store a media block whose props is not an object', () => {
      for (const props of ['https://evil.example/pixel.png', null, 1, ['https://evil.example/pixel.png']]) {
        const blocks = makeBlocks({ id: '7', type: 'image', props, content: [], children: [] });
        expect(rejectedUrls(blocks), JSON.stringify(props)).toEqual(['[invalid props]']);
      }
      const withoutProps = makeBlocks({ id: '8', type: 'video', content: [], children: [] });
      expect(rejectedUrls(withoutProps)).toEqual(['[invalid props]']);
    });

    it('skips list items that are not blocks', () => {
      expect(rejectedUrls('[null, 1, "text", {"props": {"url": "//evil.example"}}]')).toEqual([]);
    });
  });
});
