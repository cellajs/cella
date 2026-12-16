// review:reviewed by:flipvanhaaren (2026-12-16, 0f1770a8)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { FormProvider, useForm } from 'react-hook-form';
import { action } from 'storybook/actions';
import { expect, userEvent } from 'storybook/test';
import * as z from 'zod';
import { Button } from '~/modules/ui/button';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '~/modules/ui/form';
import { formResolver } from '~/utils/form-resolver';

/** Building forms with React Hook Form and Zod. */
const meta: Meta<typeof FormProvider> = {
  title: 'ui/Form',
  component: FormProvider,
  tags: ['autodocs'],
  argTypes: {},
  render: (args) => <ProfileForm {...args} />,
} satisfies Meta<typeof FormProvider>;

export default meta;

type Story = StoryObj<typeof meta>;

const formSchema = z.object({ username: z.string().min(6, { message: 'Username must be at least 6 characters.' }) });

function ProfileForm(args: Story['args']) {
  const form = useForm<z.infer<typeof formSchema>>({ resolver: formResolver(formSchema), defaultValues: { username: '' } });
  function onSubmit(values: z.infer<typeof formSchema>) {
    action('onSubmit')(values);
  }
  return (
    <FormProvider {...args} {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-8">
        <FormField
          control={form.control}
          name="username"
          render={({ field }) => (
            <FormItem>
              <FormLabel help="This is your public display name.">Username</FormLabel>
              <FormControl>
                <input className="border-input bg-background w-full rounded-md border px-3 py-2" placeholder="username" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit" className="self-start">
          Submit
        </Button>
      </form>
    </FormProvider>
  );
}

export const Default: Story = {};

export const ShouldSucceedOnSubmit: Story = {
  name: 'when typing a valid username, should not show an error message',
  tags: ['!dev', '!autodocs'],
  play: async ({ canvas, step }) => {
    await step('Type a valid username', async () => {
      await userEvent.type(await canvas.findByRole('textbox', { name: /username/i }), 'mockuser');
    });

    await step('Click the submit button', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: /submit/i }));
      expect(await canvas.queryByText(/username must be at least 6 characters/i, { exact: true })).toBeNull();
    });
  },
};

export const ShouldWarnOnSubmit: Story = {
  name: 'when typing a short username, should show an error message',
  tags: ['!dev', '!autodocs'],
  play: async ({ canvas, step }) => {
    await step('Type a short username', async () => {
      await userEvent.type(await canvas.findByRole('textbox', { name: /username/i }), 'fail');
    });

    await step('Click the submit button', async () => {
      await userEvent.click(await canvas.findByRole('button', { name: /submit/i }));
      expect(await canvas.queryByText(/username must be at least 6 characters/i, { exact: true })).toBeVisible();
    });
  },
};
