// review:unreviewed

import { KeyRoundIcon, LogOutIcon, SmartphoneIcon, UnplugIcon } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { isAuthMethodEnabled } from 'shared';
import {
  type RecoverableFactor,
  useDeleteUserFactorMutation,
  useDeleteUserIdentitiesMutation,
  useRevokeUserSessionsMutation,
} from '~/modules/auth/account/query';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { NamedText } from '~/modules/common/named-text';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { Button } from '~/modules/ui/button';
import type { BaseUser } from '~/modules/user/types';
import { useCurrentUser, useUserStore } from '~/modules/user/user-store';

/** Each action asks for a confirmation and a step-up, and emails the user. */
export function UserAccountRecovery({ user }: { user: BaseUser }) {
  const { t } = useTranslation();
  const currentUser = useCurrentUser();
  const isSystemAdmin = useUserStore((state) => state.isSystemAdmin);
  const triggerRef = useRef<HTMLButtonElement>(null);

  if (!isSystemAdmin || currentUser.id === user.id) return null;

  const open = (id: string, title: string, description: ReactNode, content: ReactNode) =>
    dialoger.getState().create(content, { id, triggerRef, className: 'sm:max-w-xl', title, description });

  return (
    <section className="flex flex-col gap-3" aria-labelledby="account-recovery">
      <h3 id="account-recovery" className="text-sm font-medium">
        {t('c:account_recovery')}
      </h3>
      <p className="text-muted-foreground text-sm">{t('c:account_recovery.text')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          ref={triggerRef}
          variant="secondary"
          onClick={() =>
            open(
              'revoke-sessions',
              t('c:sign_out_everywhere'),
              <NamedText i18nKey="c:confirm.sign_out_everywhere" name={user.name} />,
              <RevokeSessionsConfirm userId={user.id} />,
            )
          }
        >
          <LogOutIcon />
          {t('c:sign_out_everywhere')}
        </Button>
        {isAuthMethodEnabled('passkey') && (
          <Button
            variant="secondary"
            onClick={() =>
              open(
                'remove-passkeys',
                t('c:remove_passkeys'),
                <NamedText i18nKey="c:confirm.remove_passkeys" name={user.name} />,
                <RemoveFactorConfirm userId={user.id} factor="passkey" />,
              )
            }
          >
            <KeyRoundIcon />
            {t('c:remove_passkeys')}
          </Button>
        )}
        {isAuthMethodEnabled('totp') && (
          <Button
            variant="secondary"
            onClick={() =>
              open(
                'remove-totp',
                t('c:remove_totp'),
                <NamedText i18nKey="c:confirm.remove_totp" name={user.name} />,
                <RemoveFactorConfirm userId={user.id} factor="totp" />,
              )
            }
          >
            <SmartphoneIcon />
            {t('c:remove_totp')}
          </Button>
        )}
        <Button
          variant="secondary"
          onClick={() =>
            open(
              'remove-identities',
              t('c:remove_identities'),
              <NamedText i18nKey="c:confirm.remove_identities" name={user.name} />,
              <RemoveIdentitiesConfirm userId={user.id} />,
            )
          }
        >
          <UnplugIcon />
          {t('c:remove_identities')}
        </Button>
      </div>
    </section>
  );
}

function RevokeSessionsConfirm({ userId }: { userId: string }) {
  const overlay = useOverlayClose();
  const { mutate, isPending } = useRevokeUserSessionsMutation(userId);
  return <DeleteForm label="c:sign_out_everywhere" onConfirm={() => mutate(undefined, { onSuccess: () => overlay?.close() })} loading={isPending} />;
}

function RemoveFactorConfirm({ userId, factor }: { userId: string; factor: RecoverableFactor }) {
  const overlay = useOverlayClose();
  const { mutate, isPending } = useDeleteUserFactorMutation(userId, factor);
  return (
    <DeleteForm
      label={factor === 'passkey' ? 'c:remove_passkeys' : 'c:remove_totp'}
      onConfirm={() => mutate(undefined, { onSuccess: () => overlay?.close() })}
      loading={isPending}
    />
  );
}

function RemoveIdentitiesConfirm({ userId }: { userId: string }) {
  const overlay = useOverlayClose();
  const { mutate, isPending } = useDeleteUserIdentitiesMutation(userId);
  return <DeleteForm label="c:remove_identities" onConfirm={() => mutate(undefined, { onSuccess: () => overlay?.close() })} loading={isPending} />;
}
