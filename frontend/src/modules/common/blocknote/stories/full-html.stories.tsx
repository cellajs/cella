import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { BlockNote } from '~/modules/common/blocknote/blocknote-editor';
import { BlockNoteFullHtml } from '~/modules/common/blocknote/full-html';
import { type ToggleName, toggleFixture } from '~/modules/common/blocknote/stories/toggle-fixtures';
import { SearchScope } from '~/modules/common/match-highlight/match-scope';
import { Badge } from '~/modules/ui/badge';
import { withApp } from '~/stories/with-app';

const { document: toggleDocument, forget: forgetToggles, stored: storedToggle, store: storeToggle, arrow: toggleArrow } = toggleFixture('full-html');

const blockProps = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' };

/** A one-block document, as `deriveDocument` stores a summary. */
const summary = (type: string, value: string, props: Record<string, unknown> = {}) =>
  JSON.stringify([{ id: 'summary', type, props: { ...blockProps, ...props }, content: [{ type: 'text', text: value, styles: {} }], children: [] }]);

const longSummary = 'Check the release notes against the changelog, then publish them to every channel that announced the previous release';

/** A summary followed by a badge, in a box narrow enough to wrap the text over several lines. */
function SummaryWithBadge({ document, inline }: { document: string; inline: boolean }) {
  return (
    <div className="w-72 rounded-md border p-3" data-testid="row">
      <BlockNoteFullHtml id="summary" defaultValue={document} dense inline={inline} />
      <Badge soft className="ml-1 inline-flex" data-testid="badge">
        3
      </Badge>
    </div>
  );
}

/** The static render of a stored document: `BlockNoteFullHtml`. */
const meta = {
  title: 'common/blocknote/FullHtml',
  component: SummaryWithBadge,
  decorators: [withApp],
  parameters: { layout: 'centered' },
  args: { document: summary('paragraph', longSummary), inline: true },
} satisfies Meta<typeof SummaryWithBadge>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The last line box of the summary's text and the badge's box. */
const lastLineAndBadge = (canvasElement: HTMLElement) => {
  const lines = (canvasElement.querySelector('.bn-inline-content') as HTMLElement).getClientRects();
  return { lines: lines.length, lastLine: lines[lines.length - 1], badge: within(canvasElement).getByTestId('badge').getBoundingClientRect() };
};

/** `inline` drops the block wrappers from the layout: the badge follows the last word of a wrapped summary. */
export const InlineSummary: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText(longSummary)).toBeVisible());
    const { lines, lastLine, badge } = lastLineAndBadge(canvasElement);

    await expect(lines).toBeGreaterThan(1);
    // On the last line and to the right of its text.
    await expect(badge.left).toBeGreaterThanOrEqual(lastLine.right);
    await expect(badge.top).toBeLessThan(lastLine.bottom);
    await expect(badge.bottom).toBeGreaterThan(lastLine.top);
  },
};

/** A heading as the summary block flows inline as well. */
export const InlineHeadingSummary: Story = {
  args: { document: summary('heading', longSummary, { level: 3, isToggleable: false }) },
  play: InlineSummary.play,
};

/** Without `inline` the document is a block, and what follows it starts below. */
export const BlockSummary: Story = {
  args: { inline: false },
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText(longSummary)).toBeVisible());
    const { lastLine, badge } = lastLineAndBadge(canvasElement);
    await expect(badge.top).toBeGreaterThanOrEqual(lastLine.bottom);
  },
};

/** Every height the toggle document's box took, each before its frame painted. */
const paintedHeights: number[] = [];

/** The toggle document as static HTML, in a box that logs its heights and a click handler the arrows must not reach. */
function StaticToggles({ onBoxClick }: { onBoxClick?: () => void }) {
  const [mount, setMount] = useState(0);
  return (
    <div className="w-md">
      <button type="button" onClick={() => setMount((count) => count + 1)}>
        Remount
      </button>
      <div
        key={mount}
        data-testid="toggles"
        className="rounded-md border p-3"
        onClick={onBoxClick}
        ref={(box) => {
          if (!box) return;
          const observer = new ResizeObserver(() => paintedHeights.push(box.getBoundingClientRect().height));
          observer.observe(box);
          return () => observer.disconnect();
        }}
      >
        <BlockNoteFullHtml id="toggles" defaultValue={toggleDocument} dense />
      </div>
    </div>
  );
}

const togglesBox = (canvasElement: HTMLElement) => within(canvasElement).getByTestId('toggles');

/** A toggle starts closed unless stored open, from the first paint on: a cached document's too. */
export const TogglesStartClosed: Story = {
  render: () => <StaticToggles />,
  beforeEach: () => {
    forgetToggles();
    storeToggle('questions', true);
    paintedHeights.length = 0;
    return forgetToggles;
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const box = () => togglesBox(canvasElement);

    await waitFor(() => expect(canvas.getByText('Rollout')).toBeVisible());
    await expect(toggleArrow(box(), 'rollout')).toHaveAttribute('aria-expanded', 'false');
    await expect(canvas.getByText('Start with the beta group on Monday.')).not.toBeVisible();
    await expect(toggleArrow(box(), 'questions')).toHaveAttribute('aria-expanded', 'true');
    await expect(canvas.getByText('Ask in the channel.')).toBeVisible();

    const closedHeight = box().getBoundingClientRect().height;
    await waitFor(() => expect(paintedHeights.length).toBeGreaterThan(0));
    await step('never painted taller than closed', () => expect(Math.max(...paintedHeights)).toBeCloseTo(closedHeight, 0));

    await step('a remount paints the cached HTML closed too', async () => {
      paintedHeights.length = 0;
      await userEvent.click(canvas.getByRole('button', { name: 'Remount' }));
      await waitFor(() => expect(paintedHeights.length).toBeGreaterThan(0));
      await expect(Math.max(...paintedHeights)).toBeCloseTo(closedHeight, 0);
    });
  },
};

const boxClicked = fn();

/** The arrow opens and closes its toggle by pointer and keyboard, stores the state the editor reads, and nothing around it acts. */
export const ToggleArrow: Story = {
  render: () => <StaticToggles onBoxClick={boxClicked} />,
  beforeEach: () => {
    boxClicked.mockClear();
    return forgetToggles();
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const arrow = () => toggleArrow(togglesBox(canvasElement), 'rollout') as HTMLButtonElement;
    await waitFor(() => expect(canvas.getByText('Rollout')).toBeVisible());

    await step('a click opens it', async () => {
      await userEvent.click(arrow());
      await expect(arrow()).toHaveAttribute('aria-expanded', 'true');
      await expect(canvas.getByText('Start with the beta group on Monday.')).toBeVisible();
      await expect(storedToggle('rollout')).toBe('true');
    });

    await step('Enter closes it, Space opens it', async () => {
      arrow().focus();
      await userEvent.keyboard('{Enter}');
      await expect(arrow()).toHaveAttribute('aria-expanded', 'false');
      await expect(storedToggle('rollout')).toBe('false');
      await userEvent.keyboard(' ');
      await expect(arrow()).toHaveAttribute('aria-expanded', 'true');
      await expect(storedToggle('rollout')).toBe('true');
    });

    await expect(boxClicked).not.toHaveBeenCalled();
  },
};

/** A nested toggle opens and closes on its own and keeps its state while its parent is closed. */
export const NestedToggles: Story = {
  render: () => <StaticToggles />,
  beforeEach: forgetToggles,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const arrow = (name: ToggleName) => toggleArrow(togglesBox(canvasElement), name) as HTMLButtonElement;
    const deepText = () => canvas.getByText('Roll back with the pineapple switch.');
    await waitFor(() => expect(canvas.getByText('Rollout')).toBeVisible());

    await userEvent.click(arrow('rollout'));
    await expect(canvas.getByText('Fallback')).toBeVisible();
    await expect(deepText()).not.toBeVisible();

    await userEvent.click(arrow('fallback'));
    await expect(deepText()).toBeVisible();

    await userEvent.click(arrow('rollout'));
    await expect(canvas.getByText('Fallback')).not.toBeVisible();
    await expect(arrow('fallback')).toHaveAttribute('aria-expanded', 'true');

    await userEvent.click(arrow('rollout'));
    await expect(deepText()).toBeVisible();
  },
};

function SearchedToggles() {
  const [q, setQ] = useState('pineapple');
  return (
    <div className="w-md">
      <button type="button" onClick={() => setQ('')}>
        Clear search
      </button>
      <div data-testid="toggles" className="rounded-md border p-3">
        <SearchScope q={q}>
          <BlockNoteFullHtml id="toggles" defaultValue={toggleDocument} dense />
        </SearchScope>
      </div>
    </div>
  );
}

/** While a search has terms, a closed toggle whose children hold a match shows open, stored closed; without them it closes. */
export const ToggleSearchReveal: Story = {
  render: () => <SearchedToggles />,
  beforeEach: forgetToggles,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const arrow = (name: ToggleName) => toggleArrow(togglesBox(canvasElement), name) as HTMLButtonElement;
    await waitFor(() => expect(canvas.getByText('Roll back with the pineapple switch.')).toBeVisible());
    await expect(arrow('rollout')).toHaveAttribute('aria-expanded', 'true');
    await expect(arrow('fallback')).toHaveAttribute('aria-expanded', 'true');
    await expect(arrow('questions')).toHaveAttribute('aria-expanded', 'false');
    await expect(storedToggle('rollout')).toBeNull();
    await expect(storedToggle('fallback')).toBeNull();

    await step('the arrow closes a toggle the match opened', async () => {
      await userEvent.click(arrow('fallback'));
      await expect(arrow('fallback')).toHaveAttribute('aria-expanded', 'false');
      await expect(canvas.getByText('Roll back with the pineapple switch.')).not.toBeVisible();
      await expect(arrow('rollout')).toHaveAttribute('aria-expanded', 'true');
    });

    await step('without terms each toggle shows its stored state', async () => {
      await userEvent.click(canvas.getByRole('button', { name: 'Clear search' }));
      await waitFor(() => expect(arrow('rollout')).toHaveAttribute('aria-expanded', 'false'));
      await expect(canvas.getByText('Start with the beta group on Monday.')).not.toBeVisible();
      await expect(storedToggle('rollout')).toBeNull();
    });
  },
};

/** A static render stays mounted beside an editor of its document and follows its arrows; closed, both have one height. */
export const ToggleFollowsEditor: Story = {
  render: () => (
    <div className="flex items-start gap-4">
      <div data-testid="editor" className="w-md rounded-md border p-3">
        <BlockNote id="toggles-editor" defaultValue={toggleDocument} updateData={() => {}} sideMenu={false} trailingBlock={false} dense />
      </div>
      <div data-testid="toggles" className="w-md rounded-md border p-3">
        <BlockNoteFullHtml id="toggles" defaultValue={toggleDocument} dense />
      </div>
    </div>
  ),
  beforeEach: forgetToggles,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const editor = canvas.getByTestId('editor');
    const staticBox = togglesBox(canvasElement);
    await waitFor(() => expect(toggleArrow(editor, 'rollout')).not.toBeNull());
    await waitFor(() => expect(within(staticBox).getByText('Rollout')).toBeVisible());
    const heights = () => [editor.getBoundingClientRect().height, staticBox.getBoundingClientRect().height];

    const [editorClosed, staticClosed] = heights();
    await expect(staticClosed).toBeCloseTo(editorClosed, 0);

    await userEvent.click(toggleArrow(editor, 'rollout') as HTMLButtonElement);
    await expect(toggleArrow(editor, 'rollout')).toHaveAttribute('aria-expanded', 'true');
    await expect(toggleArrow(staticBox, 'rollout')).toHaveAttribute('aria-expanded', 'true');
    await expect(within(staticBox).getByText('Start with the beta group on Monday.')).toBeVisible();
  },
};
