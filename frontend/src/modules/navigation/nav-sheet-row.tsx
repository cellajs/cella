// review:unreviewed

import { Link } from '@tanstack/react-router';
import type { Ref } from 'react';
import type { IconComponent } from '~/modules/common/icons/types';
import { sheeter } from '~/modules/common/sheeter/sheeter-store';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { navigationStore } from '~/modules/navigation/navigation-store';
import { Button, type ButtonProps } from '~/modules/ui/button';

type NavSheetRowProps = { icon: IconComponent; label: string; id?: string; destructive?: boolean; ref?: Ref<HTMLButtonElement> } & (
  | { onClick: () => void }
  | { render: ButtonProps['render'] }
  | { to: string; isOnline: boolean }
);

export function NavSheetRow(props: NavSheetRowProps) {
  const { icon: Icon, label, id, destructive, ref } = props;

  const isDisabled = 'to' in props && !props.isOnline;

  const linkElement =
    'to' in props ? (
      <Link
        disabled={isDisabled}
        onClick={() => {
          if (isDisabled) return toastOffline('c:offline.open_page');
          if (!navigationStore.getState().keepNavOpen) sheeter.getState().removeAll();
        }}
        to={props.to}
      />
    ) : undefined;

  return (
    <Button
      ref={ref}
      variant="ghost"
      size="lg"
      id={id}
      className="standalone:[-webkit-touch-callout:none] data-[destructive=true]:text-destructive w-full justify-start px-3 text-left select-none"
      data-destructive={destructive}
      onClick={'onClick' in props ? props.onClick : undefined}
      render={'render' in props ? props.render : linkElement}
    >
      <Icon className="size-4" />
      {label}
    </Button>
  );
}
