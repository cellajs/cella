// review:unreviewed

import { type ErrorComponentProps, Link } from '@tanstack/react-router';
import { LockIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { ApiError } from '~/lib/api';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { Button } from '~/modules/ui/button';
import { RouteErrorComponent } from '~/routes/-route-utils';

/** A channel layout route's `errorComponent`: the locked notice on a 403, the router's error notice for any other error. */
export function ChannelErrorComponent({ error, reset }: ErrorComponentProps) {
  if (error instanceof ApiError && error.status === 403) return <ChannelLockedNotice />;
  return <RouteErrorComponent error={error} reset={reset} />;
}

/** A channel the viewer may read without a membership renders its page, with the join button. */
function ChannelLockedNotice() {
  const { t } = useTranslation();

  return (
    <ContentPlaceholder icon={LockIcon} title="c:access_restricted" description="c:access_restricted.text">
      <Button render={<Link to={appConfig.defaultRedirectPath} />}>{t('c:home')}</Button>
    </ContentPlaceholder>
  );
}
