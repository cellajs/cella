import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { type ChannelEntityType, type EntityRole, hierarchy, roles } from 'shared';
import type { RoleGroupProps } from '~/modules/common/form-fields/select-roles';
import { SegmentedControl, SegmentedControlItem } from '~/modules/ui/segmented-control';
import { cn } from '~/utils/cn';

interface SelectRoleRadioProps extends RoleGroupProps {
  onChange: (value?: EntityRole) => void;
  value?: EntityRole;
  /** The channel entity whose roles are offered; every role without one. */
  entityType?: ChannelEntityType;
  /** The roles offered, overriding `entityType`'s: those the user may give. */
  options?: readonly EntityRole[];
}

/** Inside a form Field a control would take the field's label, so each segment names itself. */
function RoleSegment({ role }: { role: EntityRole }) {
  const { t } = useTranslation();
  const labelId = useId();

  return (
    <SegmentedControlItem value={role} aria-labelledby={labelId}>
      <span id={labelId}>{t(role)}</span>
    </SegmentedControlItem>
  );
}

/** One role of a few, as a segmented control. */
export function SelectRoleRadio({ onChange, value, entityType, options, label, className }: SelectRoleRadioProps) {
  const id = useId();
  const roleOptions = options ?? (entityType ? hierarchy.getRoles(entityType) : roles.all);

  return (
    <div className={cn('inline-flex items-center gap-3', className)}>
      {label && (
        <span id={id} className="text-sm font-medium">
          {label}
        </span>
      )}
      <SegmentedControl
        size="sm"
        // Without a label of its own the group takes its form field's label, which an explicit undefined would override
        {...(label && { 'aria-labelledby': id })}
        // Null selects no role and keeps the group controlled: an undefined value would make it uncontrolled until a role is picked.
        value={value ?? null}
        onValueChange={(role) => onChange(roleOptions.find((option) => option === role))}
      >
        {roleOptions.map((role) => (
          <RoleSegment key={role} role={role} />
        ))}
      </SegmentedControl>
    </div>
  );
}
