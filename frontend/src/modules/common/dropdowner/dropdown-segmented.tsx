// review:unreviewed

import { useInDrawer } from '~/modules/common/overlay/overlay-close';
import { SegmentedControl, SegmentedControlItem, SegmentedMenuGroup, SegmentedMenuItem } from '~/modules/ui/segmented-control';

interface DropdownSegmentedProps<TValue extends string> {
  label: string;
  value: TValue;
  onChange: (value: TValue) => void;
  options: readonly { value: TValue; label: string }[];
}

export function DropdownSegmented<TValue extends string>({ label, value, onChange, options }: DropdownSegmentedProps<TValue>) {
  const inDrawer = useInDrawer();

  if (inDrawer) {
    return (
      <div className="px-4.5 pb-2">
        <SegmentedControl<TValue> size="sm" className="w-full" aria-label={label} value={value} onValueChange={onChange}>
          {options.map((option) => (
            <SegmentedControlItem key={option.value} value={option.value} className="flex-1">
              {option.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
    );
  }

  return (
    <div className="px-2 pb-1">
      <SegmentedMenuGroup size="sm" className="w-full" aria-label={label} value={value} onValueChange={onChange}>
        {options.map((option) => (
          <SegmentedMenuItem key={option.value} value={option.value} className="flex-1">
            {option.label}
          </SegmentedMenuItem>
        ))}
      </SegmentedMenuGroup>
    </div>
  );
}
