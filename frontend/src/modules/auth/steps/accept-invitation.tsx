// review:unreviewed

import { useNavigate } from '@tanstack/react-router';
import { CheckIcon, InfoIcon, MailIcon, TriangleAlertIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { AuthHeader, InvitationAvatar } from '~/modules/auth/auth-header';
import type { RedeemedLink } from '~/modules/auth/types';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useAcceptInvitationTokenMutation, useConfirmInvitationAddressMutation } from '~/modules/me/query';
import type { MeUser } from '~/modules/me/types';
import { Alert, AlertDescription, AlertTitle } from '~/modules/ui/alert';
import { Button } from '~/modules/ui/button';

/** Joins as the signed-in account, which must hold the invited address; nothing happens without an explicit click. */
export function AcceptInvitationStep({ tokenData, user }: { tokenData: RedeemedLink; user: MeUser }) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const { invitation, email: invitedEmail } = tokenData;
  const accountEmail = user.email;
  const addressDiffers = invitedEmail !== accountEmail;
  // The backend refuses a token linked to another account.
  const boundToOther = !!tokenData.userId && tokenData.userId !== user.id;
  // Linked to this account through the invited inbox: the account joins without holding the invited address.
  const confirmedByLink = addressDiffers && tokenData.userId === user.id;

  const leave = () => navigate({ to: appConfig.defaultRedirectPath, replace: true });

  // `/n` resolves the route of the channel joined
  const open = () => {
    if (!invitation) return leave();
    const { tenantId, organizationId, channelId, channelType } = invitation;
    return navigate({ to: '/n', search: { tenantId, organizationId, channelId, channelType }, replace: true });
  };

  const { mutate: accept, isPending, error } = useAcceptInvitationTokenMutation();
  const { mutate: sendLink, isPending: isSending, isSuccess: linkSent } = useConfirmInvitationAddressMutation();
  const unproven = error?.type === 'invitation_address_unproven';

  if (boundToOther) {
    return (
      <>
        <AuthHeader title={t('error:user_mismatch')} description={t('error:user_mismatch.text')} />
        <Button size="block" onClick={leave}>
          {t('c:continue')}
        </Button>
      </>
    );
  }

  if (linkSent) {
    return (
      <>
        <AuthHeader
          title={t('c:invite_confirm_address_sent', { invitedEmail })}
          description={t('c:invite_confirm_address_sent.text', { accountEmail })}
        />
        <Button size="block" onClick={leave}>
          {t('c:continue')}
        </Button>
      </>
    );
  }

  return (
    <>
      <AuthHeader
        image={invitation && <InvitationAvatar invitation={invitation} />}
        title={t('c:invite_accept_as_account')}
        description={
          invitation &&
          t(invitation.organizationName ? 'c:invite_accept_as_account_in_organization.text' : 'c:invite_accept_as_account.text', {
            ...invitation,
            inviterName: tokenData.inviterName,
            role: t(`c:${invitation.role}`),
          })
        }
      />

      {unproven ? (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertTitle>{t('c:invite_confirm_address', { invitedEmail })}</AlertTitle>
          <AlertDescription>{t('c:invite_confirm_address.text', { invitedEmail, accountEmail })}</AlertDescription>
        </Alert>
      ) : confirmedByLink ? (
        <Alert variant="info">
          <InfoIcon />
          <AlertTitle>{t('c:invite_other_address')}</AlertTitle>
          <AlertDescription>{t('c:invite_address_confirmed', { invitedEmail, accountEmail })}</AlertDescription>
        </Alert>
      ) : (
        addressDiffers && (
          <Alert variant="warning">
            <TriangleAlertIcon />
            <AlertTitle>{t('c:invite_other_address')}</AlertTitle>
            <AlertDescription>{t('c:invite_other_address.text', { invitedEmail, accountEmail })}</AlertDescription>
          </Alert>
        )
      )}

      <div className="flex flex-col gap-2">
        {unproven ? (
          <SubmitButton loading={isSending} icon={<MailIcon />} size="block" onClick={() => sendLink()}>
            {t('c:invite_send_link')}
          </SubmitButton>
        ) : (
          <SubmitButton loading={isPending} icon={<CheckIcon />} size="block" onClick={() => accept(undefined, { onSuccess: open })}>
            {t('c:accept')}
          </SubmitButton>
        )}
        <Button variant="glass" size="block" disabled={isPending || isSending} onClick={leave}>
          {t('c:decline')}
        </Button>
      </div>
    </>
  );
}
