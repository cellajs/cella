// review:unreviewed

import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { EntityRole } from 'shared';
import { SegmentedControl, SegmentedControlItem } from '~/modules/ui/segmented-control';
import { cn } from '~/utils/cn';

interface SelectRoleRadioProps {
  onChange: (value?: EntityRole) => void;
  value?: EntityRole;
  options: readonly EntityRole[];
  className?: string;
}

function RoleSegment({ role }: { role: EntityRole }) {
  const { t } = useTranslation();
  const labelId = useId();

  return (
    <SegmentedControlItem value={role} aria-labelledby={labelId}>
      <span id={labelId}>{t(role)}</span>
    </SegmentedControlItem>
  );
}

export function SelectRoleRadio({ onChange, value, options, className }: SelectRoleRadioProps) {
  return (
    <div className={cn('inline-flex items-center gap-3', className)}>
      <SegmentedControl
        size="sm"
        // `undefined` would leave the group uncontrolled.
        value={value ?? null}
        onValueChange={(role) => onChange(options.find((option) => option === role))}
      >
        {options.map((role) => (
          <RoleSegment key={role} role={role} />
        ))}
      </SegmentedControl>
    </div>
  );
}
