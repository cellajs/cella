// review:unreviewed

import { useNavigate } from '@tanstack/react-router';
import { TrashIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { NamedText } from '~/modules/common/named-text';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';
import { ToolCard } from '~/modules/common/tool-card';
import { AuthorizedAppsList } from '~/modules/me/authorized-apps-list';
import { useDeleteSelfMutation } from '~/modules/me/query';
import { Button } from '~/modules/ui/button';
import { UpdateUserForm, updateUserFormId } from '~/modules/user/update-user-form';
import { useCurrentUser } from '~/modules/user/user-store';

export function AccountGeneralCard() {
  const user = useCurrentUser();

  return (
    <ToolCard title="c:general" formId={updateUserFormId(user.id)}>
      <UpdateUserForm user={user} />
    </ToolCard>
  );
}

export function AccountAuthorizedAppsCard() {
  const { t } = useTranslation();

  return (
    <ToolCard title="c:authorized_apps" description={t('c:authorized_apps.text')}>
      <AuthorizedAppsList />
    </ToolCard>
  );
}

function DeleteSelf() {
  const navigate = useNavigate();
  const overlay = useOverlayClose();

  const { mutate: deleteSelf, isPending, error } = useDeleteSelfMutation();
  // The toast explains a `last_admin` rejection; the dialog names the organizations it applies to.
  const lastAdminOf = error?.type === 'last_admin' && Array.isArray(error.organizationNames) ? error.organizationNames : [];

  const deleteAndSignOut = () =>
    deleteSelf(undefined, {
      onSuccess: () => {
        void navigate({ to: '/auth/sign-out', replace: true, search: { force: true } });
        overlay?.close();
      },
    });

  return (
    <div className="flex flex-col gap-4">
      {lastAdminOf.length > 0 && (
        <p className="text-sm">
          <NamedText i18nKey="c:last_admin_of.text" values={{ names: lastAdminOf }} />
        </p>
      )}
      <DeleteForm label="c:delete_account" onConfirm={deleteAndSignOut} loading={isPending} />
    </div>
  );
}

export function AccountDeleteCard() {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const deleteButtonRef = useRef<HTMLButtonElement>(null);

  const openDeleteDialog = () =>
    dialoger.getState().create(<DeleteSelf />, {
      id: 'delete-account',
      triggerRef: deleteButtonRef,
      className: 'sm:max-w-xl',
      title: t('c:delete_account'),
      description: <NamedText i18nKey="c:confirm.delete_account" values={{ email: user.email ?? '' }} />,
    });

  return (
    <ToolCard title="c:delete_account" description={t('c:delete_account.text')}>
      <Button ref={deleteButtonRef} variant="destructive" className="w-full sm:w-auto" onClick={openDeleteDialog}>
        <TrashIcon />
        {t('c:delete_account')}
      </Button>
    </ToolCard>
  );
}
