import type { Meta, StoryObj } from '@storybook/react-vite';
import { useRef, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { BlockNote } from '~/modules/common/blocknote/blocknote-editor';
import { BlockNoteFullHtml } from '~/modules/common/blocknote/full-html';
import { toggleFixture } from '~/modules/common/blocknote/stories/toggle-fixtures';
import { DescriptionLayers } from '~/modules/common/description/description-layers';
import { useInPlaceDescription } from '~/modules/common/description/use-in-place-description';
import { SearchScope } from '~/modules/common/match-highlight/match-scope';
import { withApp } from '~/stories/with-app';

const { document: toggleDocument, forget: forgetToggles, stored: storedToggle, arrow: toggleArrow } = toggleFixture('in-place');

const text = (value: string) => [{ type: 'text', text: value, styles: {} }];
const blockProps = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' };
const checklistItem = (checkboxId: string, value: string, checked: boolean) => ({
  id: checkboxId,
  type: 'checklistItem',
  props: { textColor: 'default', textAlignment: 'left', checkboxId, checked },
  content: text(value),
  children: [],
});

const sampleDocument = JSON.stringify([
  { id: 'title', type: 'heading', props: { ...blockProps, level: 3, isToggleable: false }, content: text('Launch checklist'), children: [] },
  {
    id: 'intro',
    type: 'paragraph',
    props: blockProps,
    content: text('Hover to warm the editor, click this text to edit, press Escape to leave.'),
    children: [],
  },
  checklistItem('copy', 'Write the release notes', true),
  checklistItem('review', 'Review the screenshots', false),
]);

/** Delay before a resting pointer warms the editor, so a pointer passing over warms nothing. */
const hoverWarmMs = 200;

interface InPlaceDescriptionDemoProps {
  document?: string;
  /** A search query whose matches the views paint. */
  q?: string;
}

/**
 * One description shown in place over a sample document, its editor standalone since Storybook has no relay. The app part is
 * what each app writes: it owns `editing`, warms on hover and leaves editing on Escape.
 */
function InPlaceDescriptionDemo({ document = sampleDocument, q }: InPlaceDescriptionDemoProps) {
  // The cache: the editor's commits write it, and the static renders it.
  const [description, setDescription] = useState(document);
  const [editing, setEditing] = useState(false);
  const inPlace = useInPlaceDescription({ editing, canEdit: true, description, cursorAtPoint: true });
  const hoverTimer = useRef(0);

  const state = editing ? 'editing' : inPlace.holding ? 'holding' : inPlace.editorMounted ? 'warm' : 'static';

  return (
    <SearchScope q={q}>
      <div className="w-xl">
        <p className="text-muted-foreground mb-2 text-xs">
          State: <span data-testid="description-state">{state}</span>
        </p>
        <DescriptionLayers
          inPlace={inPlace}
          data-testid="description"
          className="min-h-8 rounded-md border p-3"
          onMouseEnter={() => {
            hoverTimer.current = window.setTimeout(() => inPlace.warm('hover'), hoverWarmMs);
          }}
          onMouseLeave={() => {
            clearTimeout(hoverTimer.current);
            inPlace.cool('hover');
          }}
          onClick={() => setEditing(true)}
          staticView={
            <BlockNoteFullHtml id="description-static" defaultValue={inPlace.staticOverride ?? description} onReady={inPlace.onStaticReady} />
          }
          editor={
            <BlockNote
              id="description-editor"
              defaultValue={description}
              updateData={setDescription}
              contentApiRef={inPlace.apiRef}
              onEditorReady={inPlace.onEditorReady}
              onEscape={() => setEditing(false)}
              sideMenu={false}
              dense
            />
          }
        />
      </div>
    </SearchScope>
  );
}

/** The lifecycle of a description shown in place: `useInPlaceDescription` with `<DescriptionLayers>`. */
const meta = {
  title: 'common/description/InPlaceDescription',
  component: InPlaceDescriptionDemo,
  decorators: [withApp],
  parameters: { layout: 'centered' },
} satisfies Meta<typeof InPlaceDescriptionDemo>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The static view; the warm editor behind it renders the same text. */
const staticView = (canvasElement: HTMLElement) => within(canvasElement.querySelector('#description-static') as HTMLElement);

/** The checkbox the static renders for a checklist item. */
const staticCheckbox = (canvasElement: HTMLElement, checkboxId: string) =>
  canvasElement.querySelector<HTMLInputElement>(`#description-static input[data-checkbox-id="${checkboxId}"]`);

/** Hover warms the editor, a checkbox on the static toggles through it, a text click edits, Escape leaves. */
export const Lifecycle: Story = {
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const state = () => canvas.getByTestId('description-state').textContent;

    await waitFor(() => expect(staticView(canvasElement).getByText('Launch checklist')).toBeVisible());
    await expect(state()).toBe('static');

    await step('hover warms the editor behind the static', async () => {
      await userEvent.hover(canvas.getByTestId('description'));
      await waitFor(() => expect(state()).toBe('warm'));
      await waitFor(() => expect(canvasElement.querySelector('.bn-editor')).not.toBeNull());
    });

    await step('a checkbox on the static toggles through the editor', async () => {
      await expect(staticCheckbox(canvasElement, 'review')).not.toBeChecked();
      // The static renders its checkbox disabled, so the click goes to the wrapper.
      await userEvent.click(staticCheckbox(canvasElement, 'review')?.closest('.checklist-checkbox-wrapper') as HTMLElement);
      await waitFor(() => expect(staticCheckbox(canvasElement, 'review')).toBeChecked());
      await expect(state()).toBe('warm');
    });

    await step('a text click edits with the cursor at the click', async () => {
      await userEvent.click(staticView(canvasElement).getByText(/click this text to edit/));
      await waitFor(() => expect(state()).toBe('editing'));
      await waitFor(() => expect(document.activeElement?.closest('.bn-editor')).not.toBeNull());
    });

    await step('Escape hands off to the static', async () => {
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(state()).toBe('warm'));
      await expect(staticView(canvasElement).getByText('Launch checklist')).toBeVisible();
      await expect(staticCheckbox(canvasElement, 'review')).toBeChecked();
    });
  },
};

const staticRoot = (canvasElement: HTMLElement) => canvasElement.querySelector('#description-static') as HTMLElement;
const editorRoot = (canvasElement: HTMLElement) => canvasElement.querySelector('#description-editor') as HTMLElement;

/** A toggle opened on the static shows open in the editor that was warm before it, and one closed in the editor shows closed after. */
export const ToggleHandOff: Story = {
  args: { document: toggleDocument },
  beforeEach: forgetToggles,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const state = () => canvas.getByTestId('description-state').textContent;
    const editorArrow = () => toggleArrow(editorRoot(canvasElement), 'rollout') as HTMLButtonElement;
    await waitFor(() => expect(staticView(canvasElement).getByText('Rollout')).toBeVisible());

    await step('the static opens a toggle behind which the warm editor drew it closed', async () => {
      await userEvent.hover(canvas.getByTestId('description'));
      await waitFor(() => expect(editorArrow()).not.toBeNull());
      await expect(editorArrow()).toHaveAttribute('aria-expanded', 'false');
      await userEvent.click(toggleArrow(staticRoot(canvasElement), 'rollout') as HTMLButtonElement);
      await expect(staticView(canvasElement).getByText('Start with the beta group on Monday.')).toBeVisible();
      await expect(state()).toBe('warm');
    });

    await step('editing shows it open', async () => {
      await userEvent.click(staticView(canvasElement).getByText('Read the plan below.'));
      await waitFor(() => expect(state()).toBe('editing'));
      await expect(editorArrow()).toHaveAttribute('aria-expanded', 'true');
      await expect(within(editorRoot(canvasElement)).getByText('Start with the beta group on Monday.')).toBeVisible();
    });

    await step('closed in the editor, the static shows it closed', async () => {
      await userEvent.click(editorArrow());
      await expect(storedToggle('rollout')).toBe('false');
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(state()).toBe('warm'));
      await expect(toggleArrow(staticRoot(canvasElement), 'rollout')).toHaveAttribute('aria-expanded', 'false');
      await expect(staticView(canvasElement).getByText('Start with the beta group on Monday.')).not.toBeVisible();
    });
  },
};

/** A click into content a search match revealed stores its toggles open: the editor it starts shows that content at the click. */
export const EditRevealedContent: Story = {
  args: { document: toggleDocument, q: 'pineapple' },
  beforeEach: forgetToggles,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const revealed = 'Roll back with the pineapple switch.';
    await waitFor(() => expect(staticView(canvasElement).getByText(revealed)).toBeVisible());
    await expect(storedToggle('rollout')).toBeNull();

    await userEvent.hover(canvas.getByTestId('description'));
    await waitFor(() => expect(toggleArrow(editorRoot(canvasElement), 'fallback')).toHaveAttribute('aria-expanded', 'false'));

    const target = staticView(canvasElement).getByText(revealed);
    const rect = target.getBoundingClientRect();
    await userEvent.pointer({ keys: '[MouseLeft]', target, coords: { clientX: rect.left + 40, clientY: rect.top + rect.height / 2 } });
    await waitFor(() => expect(canvas.getByTestId('description-state').textContent).toBe('editing'));
    await expect(storedToggle('rollout')).toBe('true');
    await expect(storedToggle('fallback')).toBe('true');
    await expect(within(editorRoot(canvasElement)).getByText(revealed)).toBeVisible();
    await waitFor(() => expect(document.getSelection()?.anchorNode?.textContent).toBe(revealed));
  },
};
