// review:reviewed by:flipvanhaaren (2026-12-16, a438f9ed)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '~/modules/ui/accordion';

/** A vertically stacked set of interactive headings that each reveal a section of content. */
const meta = {
  title: 'ui/Accordion',
  component: Accordion,
  tags: ['autodocs'],
  argTypes: {
    multiple: { control: { type: 'boolean' } },
  },
  args: {},
  render: (args) => (
    <Accordion {...args}>
      <AccordionItem value="item-1">
        <AccordionTrigger>Is it accessible?</AccordionTrigger>
        <AccordionContent>Yes. It adheres to the WAI-ARIA design pattern.</AccordionContent>
      </AccordionItem>
      <AccordionItem value="item-2">
        <AccordionTrigger>Is it styled?</AccordionTrigger>
        <AccordionContent>Yes. It comes with default styles that matches the other components' aesthetic.</AccordionContent>
      </AccordionItem>
      <AccordionItem value="item-3">
        <AccordionTrigger>Is it animated?</AccordionTrigger>
        <AccordionContent>Yes. It's animated by default, but you can disable it if you prefer.</AccordionContent>
      </AccordionItem>
    </Accordion>
  ),
} satisfies Meta<typeof Accordion>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Only one item is open at a time. */
export const Default: Story = {};

export const ShouldOnlyOpenOne: Story = {
  name: 'when accordions are clicked, should open only one item at a time',
  args: {},
  tags: ['!dev', '!autodocs'],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const accordions = await canvas.getAllByRole('button');

    // Base UI keeps closed panels mounted: only `[data-open]` marks an open panel
    for (const trigger of accordions) {
      await userEvent.click(trigger);
      await waitFor(() => {
        const open = canvasElement.querySelectorAll('[role="region"][data-open]');
        return expect(open.length).toBe(1);
      });
    }

    await userEvent.click(accordions[accordions.length - 1]);
    await waitFor(() => {
      const open = canvasElement.querySelectorAll('[role="region"][data-open]');
      return expect(open.length).toBe(0);
    });
  },
};

export const ShouldOpenAll: Story = {
  name: 'when accordions are clicked, should open all items one at a time',
  args: { multiple: true },
  tags: ['!dev', '!autodocs'],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const accordions = await canvas.getAllByRole('button');

    for (let i = 0; i < accordions.length; i++) {
      await userEvent.click(accordions[i]);
      await waitFor(() => {
        const open = canvasElement.querySelectorAll('[role="region"][data-open]');
        return expect(open.length).toBe(i + 1);
      });
    }

    for (let i = accordions.length - 1; i > 0; i--) {
      await userEvent.click(accordions[i]);
      await waitFor(() => {
        const open = canvasElement.querySelectorAll('[role="region"][data-open]');
        return expect(open.length).toBe(i);
      });
    }

    await userEvent.click(accordions[0]);
    await waitFor(() => {
      const open = canvasElement.querySelectorAll('[role="region"][data-open]');
      return expect(open.length).toBe(0);
    });
  },
};
