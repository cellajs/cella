// review:unreviewed

// @vitest-environment jsdom
import { appConfig } from 'shared';
import { describe, expect, it } from 'vitest';
import { blocksForExport, getHeadlessEditor } from '~/modules/common/blocknote/helpers/blocknote-helpers';
import { watchPageMedia } from '~/modules/common/blocknote/tests/page-media';
import type { CustomBlock } from '~/modules/common/blocknote/types';

const organizationId = '11111111-1111-4111-8111-111111111111';
const linkedId = '0b8e0c43-7c3c-4b1e-9a77-2f5f0c1d2e3f';
const unlinkedId = '1b8e0c43-7c3c-4b1e-9a77-2f5f0c1d2e3f';
const fileLink = (id: string) => (id === linkedId ? 'https://example.com/2ddgijh/a7' : null);

const text = (value: string) => [{ type: 'text', text: value, styles: {} }];
const block = (type: string, props: Record<string, unknown>, content?: unknown, children: unknown[] = []) => ({
  id: `${type}-${Math.random()}`,
  type,
  props,
  content,
  children,
});
const media = (type: string, url: string, name: string, caption = '') => block(type, { url, name, caption, attachmentId: url });

const fetched = watchPageMedia(/outside\.test/);

const markdownOf = (blocks: ReturnType<typeof block>[]) =>
  getHeadlessEditor().blocksToMarkdownLossy(blocksForExport(blocks as unknown as CustomBlock[], { organizationId, fileLink }));

describe('blocksForExport', () => {
  it('writes todos as one checklist, checked state kept', () => {
    const markdown = markdownOf([
      block('checklistItem', { checked: false }, text('Open todo')),
      block('checklistItem', { checked: true }, text('Done todo')),
    ]);

    expect(markdown).toContain('* [ ] Open todo\n* [x] Done todo');
  });

  it('writes a callout as a quote, and a code block after it keeps its fence', () => {
    const markdown = markdownOf([
      block('notify', { type: 'warning' }, text('Careful here')),
      block('codeBlock', { language: 'typescript' }, text('const a = 1;')),
    ]);

    expect(markdown).toMatch(/^> .*Careful here$/m);
    expect(markdown).toContain('\n```typescript\nconst a = 1;\n```');
  });

  it('writes a file as its link, else its name, never its attachment id', () => {
    const markdown = markdownOf([
      media('image', linkedId, 'screenshot.png', 'The bug'),
      media('file', unlinkedId, 'log.txt'),
      media('video', unlinkedId, 'repro.mp4'),
    ]);

    expect(markdown).toContain('[screenshot.png](https://example.com/2ddgijh/a7)\n\n*The bug*');
    expect(markdown).toContain('\nlog.txt\n');
    expect(markdown).toContain('\nrepro.mp4\n');
    expect(markdown).not.toContain(linkedId);
    expect(markdown).not.toContain(unlinkedId);
  });

  it('shows an image whose URL serves its bytes', () => {
    const key = `${organizationId}/user/key.webp`;

    expect(markdownOf([media('image', key, 'public.webp')])).toContain(`![public.webp](${appConfig.s3.publicCDNUrl}/${key})`);
  });

  it('writes a mention as @name and a table with its first row as header', () => {
    const mention = { type: 'mention', props: { id: 'u1', slug: 'jane', name: 'Jane' } };
    const cell = (value: string) => ({ type: 'blockTableCell', props: {}, content: [block('paragraph', {}, text(value))] });
    const rows = [{ cells: [cell('a'), cell('b')] }, { cells: [cell('1'), cell('2')] }];
    const markdown = markdownOf([
      block('paragraph', {}, [...text('Ping '), mention]),
      block('blockTable', {}, { type: 'blockTableContent', columnWidths: [undefined, undefined], rows }),
    ]);

    expect(markdown).toContain('Ping @Jane');
    expect(markdown).toMatch(/\| a +\| b +\|\n\| -+ \| -+ \|\n\| 1 +\| 2 +\|/);
  });
});

// A copy, cut or drag builds media in the page: fetching an outside picture tells its host who copied it and when
describe('media from another site in an export', () => {
  it('must not build it as media in the page or in the app it is pasted into: it is a link, labeled by it or else by its address', () => {
    fetched.length = 0;
    const html = getHeadlessEditor().blocksToHTMLLossy([
      media('image', 'https://outside.test/chart.png', 'Release chart'),
      media('image', '//outside.test/pixel.png', ''),
      media('image', 'file://outside.test/share/pixel.png', ''),
      media('video', 'https://outside.test/clip.mp4', 'clip.mp4'),
      media('audio', 'https://outside.test/talk.mp3', ''),
    ] as never);

    const { body } = new DOMParser().parseFromString(html, 'text/html');
    const links = [...body.querySelectorAll('a')].map((link) => [link.getAttribute('href'), link.textContent]);
    expect([links, body.querySelectorAll('img, video, audio').length, fetched]).toEqual([
      [
        ['https://outside.test/chart.png', 'Release chart'],
        ['//outside.test/pixel.png', '//outside.test/pixel.png'],
        ['file://outside.test/share/pixel.png', 'file://outside.test/share/pixel.png'],
        ['https://outside.test/clip.mp4', 'clip.mp4'],
        ['https://outside.test/talk.mp3', 'https://outside.test/talk.mp3'],
      ],
      0,
      [],
    ]);
  });

  it('must not keep the address of a picture nested under a file in a copy: it is its name, as a top-level one is', () => {
    fetched.length = 0;
    const file = block('file', { url: unlinkedId, name: 'log.txt', attachmentId: unlinkedId }, undefined, [
      media('image', 'https://outside.test/nested.png', 'nested.png'),
    ]);
    const markdown = markdownOf([file]);

    expect([markdown.includes('nested.png'), markdown.includes('outside.test'), fetched]).toEqual([true, false, []]);
  });

  it("keeps the app's own public picture an image", () => {
    const key = `${organizationId}/user/key.webp`;
    const html = getHeadlessEditor().blocksToHTMLLossy(blocksForExport([media('image', key, 'public.webp')] as never, { organizationId }));
    expect(new DOMParser().parseFromString(html, 'text/html').querySelector('img')?.getAttribute('src')).toBe(`${appConfig.s3.publicCDNUrl}/${key}`);
  });
});
