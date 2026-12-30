// review:unreviewed

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const { DocumentClamp } = await import('~/modules/common/blocknote/document-clamp');

const documentOf = (paragraphs: number) =>
  JSON.stringify(Array.from({ length: paragraphs }, () => ({ type: 'paragraph', content: [{ type: 'text', text: 'word '.repeat(150) }] })));

let root: Root;
let container: HTMLDivElement;
// jsdom lays nothing out: the clamp reads a desktop card's width and font size, and the content height a test sets.
let contentHeight = 0;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({ fontSize: '14px' } as CSSStyleDeclaration);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(768);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => contentHeight);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  contentHeight = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = (document: string, expanded = false, onExpand = vi.fn()) =>
  act(() =>
    root.render(
      <DocumentClamp document={document} expanded={expanded} onExpand={onExpand}>
        <p>content</p>
      </DocumentClamp>,
    ),
  );

const clampBox = () => container.querySelector<HTMLElement>('[style*="max-height"]');
const showAll = () => container.querySelector('button');

describe('DocumentClamp', () => {
  it('cuts a long document to the preview and expands on Show all', async () => {
    const onExpand = vi.fn();
    await render(documentOf(8), false, onExpand);
    expect(clampBox()?.style.maxHeight).toBe('18em');
    expect(showAll()?.textContent).toBe('c:show_all');
    act(() => showAll()?.click());
    expect(onExpand).toHaveBeenCalledOnce();
  });

  it('shows a short or an expanded document whole', async () => {
    await render(documentOf(2));
    expect(clampBox()).toBeNull();
    await render(documentOf(8), true);
    expect(clampBox()).toBeNull();
    expect(showAll()).toBeNull();
  });

  it('offers nothing when the rendered content fits the preview after all', async () => {
    contentHeight = 120;
    await render(documentOf(8));
    expect(clampBox()).not.toBeNull();
    expect(showAll()).toBeNull();
  });
});
