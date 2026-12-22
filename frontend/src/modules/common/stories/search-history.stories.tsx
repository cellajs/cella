// review:unreviewed

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { AppSearch } from '~/modules/navigation/app-search';
import { navigationStore } from '~/modules/navigation/navigation-store';
import { Dialog } from '~/modules/ui/dialog';
import { withApp } from '~/stories/with-app';

const recentSearches = [
  { q: 'passkeys', filters: {} },
  { q: 'sessions', filters: { type: ['organization'] } },
];

/** Recent searches of the app search: the latest shows with its chips, picking it runs it again, its X forgets it. */
const meta = { title: 'common/SearchHistory', decorators: [withApp], parameters: { layout: 'padded' } } satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const AppSearchHistory: Story = {
  beforeEach: () => {
    navigationStore.setState({ recentSearches });
    return () => navigationStore.setState({ recentSearches: [] });
  },
  // The search bar's close X is a dialog part and needs a dialog root, which the dialoger renders in the app.
  render: () => (
    <Dialog>
      <div className="w-[36rem]">
        <AppSearch />
      </div>
    </Dialog>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('the remove button forgets the latest search', async () => {
      const latest = await canvas.findByRole('option', { name: /passkeys/ });
      await userEvent.click(within(latest).getByRole('button'));

      await expect(navigationStore.getState().recentSearches).toEqual([recentSearches[1]]);
    });

    await step('the next search shows with its type, and a pick runs it again', async () => {
      const latest = await canvas.findByRole('option', { name: /sessions/ });
      await expect(latest).toHaveTextContent(/organization/i);
      await userEvent.click(latest);

      // The type comes back as a chip; stories register no channel lists, so the strip offers no type
      await waitFor(() => expect(canvas.getAllByText(/^organizations?$/i).length).toBeGreaterThan(0));
    });
  },
};
