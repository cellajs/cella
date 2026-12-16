// review:unreviewed

// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { PullToRefresh } from '~/modules/shell/pull-to-refresh';

let root: Root;
let container: HTMLDivElement;

beforeEach(async () => {
  sheeter.setState({ sheets: [] });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <PullToRefresh onRefresh={vi.fn()} />
      </QueryClientProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

/** jsdom has no `Touch` constructor: the touch list is a plain array. */
async function touch(type: string, y?: number, target: Element = document.body) {
  const event = new Event(type, { bubbles: true });
  const touches = y === undefined ? [] : [{ clientY: y, screenY: y }];
  Object.defineProperty(event, 'targetTouches', { value: touches });
  await act(async () => target.dispatchEvent(event));
}

const isIndicatorShown = () => !!container.querySelector('title');

describe('pull to refresh', () => {
  it('drops a pull the browser cancels', async () => {
    await touch('touchstart', 10);
    await touch('touchmove', 200);
    expect(isIndicatorShown()).toBe(true);
    expect(document.body.classList.contains('overflow-hidden')).toBe(true);

    await touch('touchcancel');

    expect(isIndicatorShown()).toBe(false);
    expect(document.body.classList.contains('overflow-hidden')).toBe(false);
  });

  it('drops a pull when an overlay opens mid-pull, and starts none while it stays open', async () => {
    await touch('touchstart', 10);
    await touch('touchmove', 200);

    await act(async () => sheeter.getState().create(null, { id: 'sheet', side: 'left', triggerRef: createRef() }));

    expect(isIndicatorShown()).toBe(false);
    expect(document.body.classList.contains('overflow-hidden')).toBe(false);

    await touch('touchend');
    await touch('touchstart', 10);
    await touch('touchmove', 200);

    expect(isIndicatorShown()).toBe(false);
  });

  it('starts none from a box at its top inside a box that is scrolled down', async () => {
    const scrolled = document.createElement('div');
    const atTop = document.createElement('div');
    scrolled.append(atTop);
    container.append(scrolled);
    scrolled.scrollTop = 40;

    await touch('touchstart', 10, atTop);
    await touch('touchmove', 200, atTop);

    expect(isIndicatorShown()).toBe(false);
  });
});
