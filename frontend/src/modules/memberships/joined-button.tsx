// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { CheckIcon, UserRoundXIcon, XIcon } from 'lucide-react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { MembershipBase } from 'sdk';
import { appConfig } from 'shared';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { openConfirm } from '~/modules/common/confirm/open-confirm';
import { DropdownActionGroup, DropdownActionItem } from '~/modules/common/dropdowner/dropdown-action-item';
import { NamedText } from '~/modules/common/named-text';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { findMembership } from '~/modules/me/memberships-cache';
import { myMembershipsQueryOptions } from '~/modules/me/query';
import { type LeaveChannelProps, useLeaveChannel } from '~/modules/memberships/use-leave-channel';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

/** The viewer's role in a page header; nothing without a membership or where the More menu shows the role. */
export function HeaderJoinedButton({ channel, redirectPath }: Pick<LeaveChannelProps, 'channel' | 'redirectPath'>) {
  const { data: myMemberships } = useQuery(myMembershipsQueryOptions());
  const membership = findMembership(myMemberships?.results ?? [], channel.id);
  if (!membership || appConfig.navigation.joinedState === 'moreMenu') return null;

  return <JoinedButton channel={channel} role={membership.role} redirectPath={redirectPath} iconOnlyOnPhone />;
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

function LeaveChannelForm({ channel, redirectPath, onLeft }: LeaveChannelProps) {
  const overlay = useOverlayClose();
  const { leave, isPending } = useLeaveChannel(channel, {
    redirectPath,
    onLeft: () => {
      overlay?.close();
      onLeft?.();
    },
  });

  return <DeleteForm label="c:leave" icon={UserRoundXIcon} onConfirm={leave} loading={isPending} />;
}

interface MembershipRowsProps extends LeaveChannelProps {
  role: MembershipBase['role'];
}

/** The membership in a More menu: the role it holds, then a Leave row that asks in the menu itself. */
export function MembershipRows({ role, ...props }: MembershipRowsProps) {
  const { t } = useTranslation();
  const { channel } = props;

  return (
    <DropdownActionGroup label={t('c:joined_as', { role: t(role) })}>
      <DropdownActionItem
        icon={UserRoundXIcon}
        variant="destructive"
        confirm={{ title: <NamedText i18nKey="c:confirm.leave_channel" name={channel.name} />, content: <LeaveChannelForm {...props} /> }}
      >
        {t('c:leave_resource', { resource: t(`c:${channel.entityType}`) })}
      </DropdownActionItem>
    </DropdownActionGroup>
  );
}
