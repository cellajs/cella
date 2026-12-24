// review:unreviewed

import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { EntityRole } from 'shared';
import { SegmentedControl, SegmentedControlItem } from '~/modules/ui/segmented-control';
import { cn } from '~/utils/cn';

interface SelectRoleRadioProps<TRole extends EntityRole> {
  options: readonly TRole[];
  value?: TRole;
  onChange: (value: TRole) => void;
  className?: string;
}

function RoleSegment({ role }: { role: EntityRole }) {
  const { t } = useTranslation();
  const labelId = useId();

  // A `FormItem` around the group labels every radio with the field's label.
  return (
    <SegmentedControlItem value={role} aria-labelledby={labelId}>
      <span id={labelId}>{t(role)}</span>
    </SegmentedControlItem>
  );
}

export function SelectRoleRadio<TRole extends EntityRole>({ options, value, onChange, className }: SelectRoleRadioProps<TRole>) {
  return (
    <div className={cn('inline-flex items-center gap-3', className)}>
      <SegmentedControl<TRole | null>
        size="sm"
        // `undefined` would leave the group uncontrolled.
        value={value ?? null}
        onValueChange={(role) => role && onChange(role)}
      >
        {options.map((role) => (
          <RoleSegment key={role} role={role} />
        ))}
      </SegmentedControl>
    </div>
  );
}
