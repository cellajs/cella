// review status:unreviewed

import { getRouteApi, Link } from '@tanstack/react-router';
import { BellOffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AuthHeader } from '~/modules/auth/auth-header';
import { SubmitButton } from '~/modules/common/form-fields/submit-button';
import { useEmailCategoryMutation } from '~/modules/notification/query';
import { Button, buttonVariants } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

const route = getRouteApi('/_public/auth/unsubscribe');

/** Changes nothing until the reader confirms: email scanners open links. Names the category, never an address. */
export function UnsubscribePage() {
  const { t } = useTranslation();
  const query = route.useSearch();
  const { category } = query;

  const { mutate, isPending, variables, isSuccess } = useEmailCategoryMutation();
  const unsubscribed = isSuccess && variables?.enabled === false;
  const resubscribed = isSuccess && variables?.enabled === true;

  const settingsLink = (
    // `cn` lets the glass variant's edge color replace the base's transparent border
    <Link to="/account" hash="notifications" className={cn(buttonVariants({ variant: 'glass', size: 'block' }))}>
      {t('c:notification_settings')}
    </Link>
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
