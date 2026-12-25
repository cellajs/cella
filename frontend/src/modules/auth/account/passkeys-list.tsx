// review:unreviewed

import { onlineManager, useSuspenseQuery } from '@tanstack/react-query';
import { FingerprintPatternIcon, PlusIcon, TrashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DeviceTile } from '~/modules/auth/account/device-tile';
import { meAuthQueryOptions, useCreatePasskeyMutation, useDeletePasskeyMutation } from '~/modules/auth/account/query';
import type { Passkey } from '~/modules/auth/account/types';
import { ExpandableList } from '~/modules/common/expandable-list';
import { ExpandableTileDetail } from '~/modules/common/expandable-tile';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { Button } from '~/modules/ui/button';
import { HelpText } from '~/modules/ui/help-toggle';
import { useCurrentUser } from '~/modules/user/user-store';
import { dateShort } from '~/utils/format-date';

interface PasskeyTileProps {
  passkey: Passkey;
  onDelete: (id: string) => void;
  loading: boolean;
  /** Undeletable, with a line that says why. */
  locked: boolean;
}

function PasskeyTile({ passkey, onDelete, loading, locked }: PasskeyTileProps) {
  const { t } = useTranslation();

  return (
    <DeviceTile
      value={passkey.id}
      device={passkey}
      iconBadge={FingerprintPatternIcon}
      meta={passkey.nameOnDevice}
      details={<ExpandableTileDetail label={t('c:created_at')}>{dateShort(passkey.createdAt)}</ExpandableTileDetail>}
      actions={
        <>
          <Button variant="secondary" size="sm" className="max-sm:w-full" loading={loading} disabled={locked} onClick={() => onDelete(passkey.id)}>
            <TrashIcon />
            {t('c:delete')}
          </Button>
          {locked && <p className="text-muted-foreground text-sm">{t('c:passkey_locked.text')}</p>}
        </>
      }
    />
  );
}

export function PasskeysList() {
  const { t } = useTranslation();
  const user = useCurrentUser();

  const { mutate: createPasskey } = useCreatePasskeyMutation();
  const { mutate: deletePasskey, isPending, variables } = useDeletePasskeyMutation();

  const passkeys = useSuspenseQuery(meAuthQueryOptions()).data.passkeys;
  // The backend keeps the last passkey while MFA is on
  const lastLocked = user.mfaRequired && passkeys.length === 1;
  const resource = t('c:passkey');

  const handleDeletePasskey = (id: string) => {
    if (!onlineManager.isOnline()) return toastOffline('c:offline.delete_passkey');
    deletePasskey({ path: { passkeyId: id } });
  };

  return (
    <>
      <HelpText
        content={t('c:passkey.text')}
        className="mb-3"
        action={
          passkeys.length > 0 && (
            <Button className="-mr-2" variant="ghost" size="sm" onClick={() => createPasskey()}>
              <PlusIcon />
              {t('c:add_resource', { resource })}
            </Button>
          )
        }
      >
        <h3 className="text-sm font-medium">{t('c:passkeys')}</h3>
      </HelpText>
      <div className="mb-8">
        {passkeys.length > 0 ? (
          <div className="flex flex-col gap-2">
            <ExpandableList
              items={passkeys}
              renderItem={(passkey) => (
                <PasskeyTile
                  passkey={passkey}
                  onDelete={handleDeletePasskey}
                  loading={isPending && variables?.path.passkeyId === passkey.id}
                  locked={lastLocked}
                />
              )}
              initialDisplayCount={3}
            />
          </div>
        ) : (
          <Button className="max-sm:w-full" variant="secondary" onClick={() => createPasskey()}>
            <FingerprintPatternIcon />
            {t('c:create_resource', { resource })}
          </Button>
        )}
      </div>
    </>
  );
}
