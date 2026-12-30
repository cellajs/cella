// review:unreviewed

import { PencilLineIcon, RocketIcon } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelEntityType } from 'shared';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { KeyedTrans } from '~/modules/common/keyed-trans';
import { NamedText } from '~/modules/common/named-text';
import { prepareRolesText } from '~/modules/entities/prepare-roles-text';
import { Alert, AlertDescription } from '~/modules/ui/alert';
import { Button } from '~/modules/ui/button';

interface DraftBannerProps {
  channel: { name: string; entityType: ChannelEntityType };
  /** The dialog's buttons, which own the publish mutation. */
  publishForm: ReactNode;
}

/** Band under a draft channel's page header, for those who may publish it. Publishing sends the draft invitations. */
export function DraftBanner({ channel, publishForm }: DraftBannerProps) {
  const { t } = useTranslation();
  const buttonRef = useRef<HTMLButtonElement>(null);

  const openPublishDialog = () =>
    dialoger.getState().create(publishForm, {
      id: 'publish-channel',
      triggerRef: buttonRef,
      className: 'sm:max-w-xl',
      title: t('c:publish'),
      description: <NamedText i18nKey="c:confirm.publish_resource" name={channel.name} />,
    });

  return (
    <Alert
      variant="plain"
      className="bg-background border-input rounded-none border-0 border-b border-dashed bg-[repeating-linear-gradient(-45deg,color-mix(in_oklab,var(--foreground)_6%,transparent)_0_2px,transparent_2px_9px)] px-3 py-2"
    >
      <AlertDescription className="flex w-full items-center justify-between gap-3">
        <span className="max-w-measure text-muted-foreground flex gap-2">
          <PencilLineIcon className="text-foreground-soft mt-0.5 size-4 shrink-0" />
          <span>
            <KeyedTrans
              t={t}
              i18nKey="c:draft_banner.text"
              values={{ resource: t(`c:${channel.entityType}`), prepareRoles: prepareRolesText(channel.entityType) }}
              components={{ strong: <strong className="text-foreground font-semibold" /> }}
            />
          </span>
        </span>
        <Button ref={buttonRef} size="sm" className="shrink-0" onClick={openPublishDialog}>
          <RocketIcon className="size-3.5" />
          {t('c:publish')}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
