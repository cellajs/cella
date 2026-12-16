// review:unreviewed

import { CheckIcon, UserRoundXIcon, XIcon } from 'lucide-react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { MembershipBase } from 'sdk';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { openConfirm } from '~/modules/common/confirm/open-confirm';
import { NamedText } from '~/modules/common/named-text';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { type LeaveChannelProps, useLeaveChannel } from '~/modules/memberships/use-leave-channel';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

function LeaveChannelForm({ channel, redirectPath, callback }: LeaveChannelProps) {
  const overlay = useOverlayClose();
  const { leave, isPending } = useLeaveChannel(channel, {
    redirectPath,
    callback: (args) => {
      overlay?.close();
      callback?.(args);
    },
  });

  return <DeleteForm label="c:leave" icon={UserRoundXIcon} onConfirm={leave} loading={isPending} />;
}

interface JoinedButtonProps extends LeaveChannelProps {
  /** Shown after the check; without a role the button reads "Joined". */
  role?: MembershipBase['role'] | null;
  iconOnlyOnPhone?: boolean;
  className?: string;
}

/** Shows the joined state; a click asks to leave in a popconfirm, which is a drawer below `sm`. */
export function JoinedButton({ role, iconOnlyOnPhone = false, className, ...props }: JoinedButtonProps) {
  const { t } = useTranslation();
  const { channel } = props;

  const openLeaveConfirm = (event: MouseEvent<HTMLButtonElement>) =>
    openConfirm(event.currentTarget, {
      id: `leave-channel-${channel.id}`,
      title: <NamedText i18nKey="c:confirm.leave_channel" name={channel.name} />,
      content: <LeaveChannelForm {...props} />,
    });

  return (
    <Button size="sm" variant="outline" className={cn('group/joined-button', className)} onClick={openLeaveConfirm}>
      <CheckIcon className="text-success group-hover/joined-button:hidden group-focus-visible/joined-button:hidden group-data-dropdowner-active/joined-button:hidden" />
      <XIcon className="hidden group-hover/joined-button:block group-focus-visible/joined-button:block group-data-dropdowner-active/joined-button:block" />
      <span className={cn(iconOnlyOnPhone && 'max-xs:hidden')}>{role ? t(role) : t('c:joined')}</span>
      <span className="sr-only">{t('c:leave')}</span>
    </Button>
  );
}
