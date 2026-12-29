// review:unreviewed

import { Link, useSearch } from '@tanstack/react-router';
import { LogInIcon, MailIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { resendInvitationWithToken } from 'sdk';
import { isAuthMethodEnabled } from 'shared';
import { useSendSsoRecoveryLinkMutation } from '~/modules/auth/query';
import { ErrorNotice } from '~/modules/common/error-notice';
import { ResendInvitationButton } from '~/modules/memberships/resend-invitation-button';
import { Button } from '~/modules/ui/button';

export function AuthErrorPage() {
  const { t } = useTranslation();

  const { error: errorType, tokenId } = useSearch({ from: '/_public/auth/error' });

  // Resending needs the rejected invitation's token id: an address alone would tell anyone who was invited.
  const resendTokenId = errorType === 'invitation_expired' || errorType === 'invitation_opened' ? tokenId : undefined;
  // Any other rejection of an invitation round trip (an institution account on another address) resumes the invitation.
  const resumeTokenId = resendTokenId ? undefined : tokenId;

  // This browser may ask once for a sign-in link, which opens the account page to add the institution identity.
  const offersRecoveryLink = (errorType === 'sso_email_exists' || errorType === 'sso_email_unproven') && isAuthMethodEnabled('magic');
  const { mutate: sendRecoveryLink, isPending: isSendingRecoveryLink } = useSendSsoRecoveryLinkMutation();

  const hasPrimaryAction = !!resendTokenId || offersRecoveryLink;

  return (
    <ErrorNotice boundary="auth">
      {resendTokenId && <ResendInvitationButton send={() => resendInvitationWithToken({ body: { tokenId: resendTokenId } })} />}

      {offersRecoveryLink && (
        <Button loading={isSendingRecoveryLink} onClick={() => sendRecoveryLink()}>
          <MailIcon />
          {t('c:sso_recovery_send')}
        </Button>
      )}

      <Button
        variant={hasPrimaryAction ? 'glass' : 'default'}
        render={<Link to="/auth/authenticate" search={resumeTokenId ? { tokenId: resumeTokenId } : {}} replace />}
      >
        <LogInIcon />
        {t('c:sign_in')}
      </Button>
    </ErrorNotice>
  );
}
