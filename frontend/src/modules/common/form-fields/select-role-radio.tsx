import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { type ChannelEntityType, type EntityRole, hierarchy, roles } from 'shared';
import type { RoleGroupProps } from '~/modules/common/form-fields/select-roles';
import { SegmentedControl, SegmentedControlItem } from '~/modules/ui/segmented-control';
import { cn } from '~/utils/cn';

interface SelectRoleRadioProps extends RoleGroupProps {
  onChange: (value?: EntityRole) => void;
  value?: EntityRole;
  /** The channel entity whose roles are offered; absent offers every role. */
  entityType?: ChannelEntityType;
  /** Roles the user may give, offered in place of `entityType`'s. */
  options?: readonly EntityRole[];
}

/** Each segment names itself: inside a form `Field`, a control would take the field's label. */
function RoleSegment({ role }: { role: EntityRole }) {
  const { t } = useTranslation();
  const labelId = useId();

  return (
    <SegmentedControlItem value={role} aria-labelledby={labelId}>
      <span id={labelId}>{t(role)}</span>
    </SegmentedControlItem>
  );
}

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
        // Spread: an explicit undefined would override the label the group takes from its form field.
        {...(label && { 'aria-labelledby': id })}
        // Null selects no role and keeps the group controlled: `undefined` would leave the group uncontrolled.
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
