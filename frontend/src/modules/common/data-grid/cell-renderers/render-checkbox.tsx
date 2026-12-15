// review:unreviewed

import { type ComponentProps, useRef } from 'react';
import { Checkbox } from '~/modules/ui/checkbox';

interface RenderCheckboxProps extends Pick<ComponentProps<'input'>, 'aria-label' | 'aria-labelledby' | 'checked' | 'tabIndex' | 'disabled'> {
  indeterminate?: boolean | undefined;
  onChange: (checked: boolean, shift: boolean) => void;
}

export function RenderCheckbox({ onChange, ...props }: RenderCheckboxProps) {
  const withShiftRef = useRef(false);

  return (
    <Checkbox
      {...props}
      onClick={(e) => {
        withShiftRef.current = e.nativeEvent.shiftKey;
        e.stopPropagation();
      }}
      onCheckedChange={(checked) => onChange(!!checked, withShiftRef.current)}
    />
  );
}
