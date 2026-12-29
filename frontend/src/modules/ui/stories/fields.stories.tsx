// review:reviewed by:flipvanhaaren (2026-12-16, 4d3b3e3f)

import type { Meta, StoryObj } from '@storybook/react-vite';
import { FieldContent, FieldDescription, FieldError, FieldLabel, FieldLayout, FieldLegend, FieldSet, FieldTitle } from '~/modules/ui/field';
import { RadioGroup, RadioGroupItem } from '~/modules/ui/radio-group';
import { Switch } from '~/modules/ui/switch';

/** Layout parts of a choice tile: a label around a row of a control and its text. */
const meta = {
  title: 'ui/Fields',
  component: FieldLayout,
  tags: ['autodocs'],
  parameters: { layout: 'centered' },
} satisfies Meta<typeof FieldLayout>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Radio options as tiles: the selected tile takes a tint from `has-data-checked`, and its radio a `border-primary` ring. */
export const RadioCards: Story = {
  render: () => (
    <RadioGroup defaultValue="daily" className="lg:grid-cols-3" aria-label="Email digest">
      {['off', 'daily', 'weekly'].map((value) => (
        <FieldLabel key={value} htmlFor={`digest-${value}`} card>
          <FieldLayout>
            <RadioGroupItem id={`digest-${value}`} value={value} />
            <FieldContent>
              <FieldTitle>{value}</FieldTitle>
            </FieldContent>
          </FieldLayout>
        </FieldLabel>
      ))}
    </RadioGroup>
  ),
};

/** A fieldset labels its tiles with a legend and reports an error below them. */
export const FieldSetExample: Story = {
  render: () => (
    <FieldSet>
      <FieldLegend id="level-legend">Export level</FieldLegend>
      <RadioGroup aria-labelledby="level-legend">
        {['rows', 'files'].map((value) => (
          <FieldLabel key={value} htmlFor={`level-${value}`} card>
            <FieldLayout>
              <RadioGroupItem id={`level-${value}`} value={value} />
              <FieldContent>
                <FieldTitle>{value}</FieldTitle>
                <FieldDescription>Export the {value} of this organization.</FieldDescription>
              </FieldContent>
            </FieldLayout>
          </FieldLabel>
        ))}
      </RadioGroup>
      <FieldError>Choose an export level</FieldError>
    </FieldSet>
  ),
};

/** A disabled row dims its title. */
export const Disabled: Story = {
  render: () => (
    <FieldLabel htmlFor="disabled-switch" card>
      <FieldLayout data-disabled="true">
        <Switch id="disabled-switch" disabled />
        <FieldContent>
          <FieldTitle>Disabled option</FieldTitle>
          <FieldDescription>This option is currently disabled.</FieldDescription>
        </FieldContent>
      </FieldLayout>
    </FieldLabel>
  ),
};
