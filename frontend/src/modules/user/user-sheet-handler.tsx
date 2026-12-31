// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { CloudOffIcon, FlameKindlingIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { ContentPlaceholder, ErrorPlaceholder } from '~/modules/common/content-placeholder';
import { useUrlSheet } from '~/modules/common/sheeter/use-url-sheet';
import { PageSpinner } from '~/modules/common/spinner';
import { userQueryOptions } from '~/modules/user/query';
import { UserProfile } from '~/modules/user/user-profile';
import { useUserStore } from '~/modules/user/user-store';
import { tw } from '~/utils/tw';

export function UserSheetHandler() {
  const { t } = useTranslation();

  useUrlSheet({
    searchParamKey: 'userSheetId',
    renderContent: (id, organizationId) => <UserSheet id={id} organizationId={organizationId} />,
    // The title labels the sheet for assistive technology; the profile shows the user's own name as its heading.
    options: { side: 'right', title: t('c:profile'), titleHidden: true, className: tw('p-0 sm:w-[80vw] lg:max-w-7xl') },
  });

  return null;
}

function UserSheet({ id, organizationId }: { id: string; organizationId: string | undefined }) {
  const isOnline = useOnlineManager();
  const isSelf = useUserStore((state) => state.user?.id === id);

  const { data: user, isLoading, error, refetch } = useQuery(userQueryOptions(id));

  // A failed refetch keeps the profile it had.
  if (user) return <UserProfile user={user} organizationId={isSelf ? undefined : organizationId} />;
  if (isLoading) return <PageSpinner />;
  if (error) return <ErrorPlaceholder error={error} onRetry={() => refetch()} />;

  return <ContentPlaceholder icon={isOnline ? FlameKindlingIcon : CloudOffIcon} title={isOnline ? 'error:no_user_found' : 'c:offline.text'} />;
}
