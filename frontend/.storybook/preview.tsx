// review status:unreviewed

import type { Preview } from '@storybook/react-vite';
import { LucideProvider } from 'lucide-react';
import { appConfig } from 'shared';
import '../src/styling/tailwind.app.css';

const preview: Preview = {
  decorators: [
    (Story) => (
      <LucideProvider strokeWidth={appConfig.theme.strokeWidth}>
        <Story />
      </LucideProvider>
    ),
  ],
  parameters: {
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },

    a11y: {
      // 'todo' shows violations in the test UI without failing CI.
      test: 'todo',
    },
  },
};

export default preview;
