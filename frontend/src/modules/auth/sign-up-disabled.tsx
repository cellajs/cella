// review:unreviewed

import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { InlineLinkButton } from '~/modules/common/inline-link-button';
import { KeyedTrans } from '~/modules/common/keyed-trans';

export function SignUpDisabled({ onRequest }: { onRequest: () => void }) {
  const { t } = useTranslation();

  return (
    <>
      {t('c:sign_up_disabled.text')}
      {appConfig.has.waitlist && (
        <>
          {' '}
          <KeyedTrans t={t} i18nKey="c:request_invitation.text" components={{ request_anchor: <InlineLinkButton onClick={onRequest} /> }} />
        </>
      )}
    </>
  );
}
