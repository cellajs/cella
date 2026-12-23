// review:unreviewed

import { CheckboxGroup } from '@base-ui/react/checkbox-group';
import { Field } from '@base-ui/react/field';
import { Fieldset } from '@base-ui/react/fieldset';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { type EntityRole, roles } from 'shared';
import { Checkbox } from '~/modules/ui/checkbox';
import { FieldContent, FieldLabel, FieldLayout, FieldTitle } from '~/modules/ui/field';
import { RequiredAsterisk } from '~/modules/ui/form';
import { cn } from '~/utils/cn';

export interface RoleGroupProps {
  /** Rendered as the legend: a `FormLabel` would name every option after the group. */
  label?: ReactNode;
  className?: string;
}

interface SelectRolesProps extends RoleGroupProps {
  onChange: (value: EntityRole[]) => void;
  value?: EntityRole[];
  required?: boolean;
}

const emptyRoles: EntityRole[] = [];

/** Card tiles, one per role. Each checkbox sits in a `Field.Item`, so it takes its own tile's label. */
export function SelectRoles({ onChange, value = emptyRoles, label, required, className }: SelectRolesProps) {
  const { t } = useTranslation();

  return (
    <Fieldset.Root className="flex flex-col gap-2">
      {label && (
        <Fieldset.Legend className="text-sm font-medium">
          {label}
          {required && <RequiredAsterisk />}
        </Fieldset.Legend>
      )}
      <CheckboxGroup
        value={value}
        onValueChange={(checked) => onChange(roles.all.filter((role) => checked.includes(role)))}
        className={cn('grid gap-3 sm:grid-cols-2', className)}
      >
        {roles.all.map((role) => (
          <FieldLabel key={role} card>
            <Field.Item render={<FieldLayout />}>
              <Checkbox value={role} />
              <FieldContent>
                <FieldTitle>{t(role)}</FieldTitle>
              </FieldContent>
            </Field.Item>
          </FieldLabel>
        ))}
      </CheckboxGroup>
    </Fieldset.Root>
  );
}
