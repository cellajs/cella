// review:unreviewed

import { getRouteApi, Link } from '@tanstack/react-router';
import { BellOffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AuthHeader } from '~/modules/auth/auth-header';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useEmailCategoryMutation } from '~/modules/notification/query';
import { Button } from '~/modules/ui/button';

const route = getRouteApi('/_public/auth/unsubscribe');

/** Changes nothing until the reader confirms: email scanners open links. States the category, never an address. */
export function UnsubscribePage() {
  const { t } = useTranslation();
  const query = route.useSearch();
  const { category } = query;

  const { mutate, isPending, variables, isSuccess } = useEmailCategoryMutation();
  const unsubscribed = isSuccess && variables?.enabled === false;
  const resubscribed = isSuccess && variables?.enabled === true;

  const settingsLink = (
    <Button variant="glass" size="block" render={<Link to="/account" hash="notifications" />}>
      {t('c:notification_settings')}
    </Button>
  );

  if (resubscribed) {
    return (
      <>
        <AuthHeader title={t('c:unsubscribe_undone')} description={t('c:unsubscribe_undone.text')} />
        {settingsLink}
      </>
    );
  }

  if (unsubscribed) {
    return (
      <>
        <AuthHeader title={t('c:unsubscribe_done')} description={t(`c:unsubscribe_${category}.text`)} />
        <div className="flex flex-col gap-2">
          <Button variant="glass" size="block" disabled={isPending} onClick={() => mutate({ query, enabled: true })}>
            {t('c:unsubscribe_undo')}
          </Button>
          {settingsLink}
        </div>
      </>
    );
  }

  return (
    <>
      <AuthHeader title={t(`c:unsubscribe_${category}`)} />
      <div className="flex flex-col gap-2">
        <SubmitButton loading={isPending} icon={<BellOffIcon />} size="block" onClick={() => mutate({ query, enabled: false })}>
          {t('c:unsubscribe')}
        </SubmitButton>
        {settingsLink}
      </div>
    </>
  );
}
