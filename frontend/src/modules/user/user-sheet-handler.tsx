// review status:unreviewed

import { useQuery } from '@tanstack/react-query';
import { FlameKindlingIcon, ServerCrashIcon, WifiOffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import { useUrlSheet } from '~/modules/common/sheeter/use-url-sheet';
import { PageSpinner } from '~/modules/common/spinner';
import { userQueryOptions } from '~/modules/user/query';
import { UserProfile } from '~/modules/user/user-profile';
import { useUserStore } from '~/modules/user/user-store';
import { tw } from '~/utils/tw';

function UserSheet({ id, organizationId }: { id: string; organizationId: string | undefined }) {
  const isOnline = useOnlineManager();
  const isSelf = useUserStore((state) => state.user?.id === id);

  const { data: user, isLoading, isError } = useQuery(userQueryOptions(id));

  // A failed refetch keeps the profile it had.
  if (user) return <UserProfile user={user} organizationId={isSelf ? undefined : organizationId} />;
  if (isLoading) return <PageSpinner />;
  if (isError) return <ContentPlaceholder icon={ServerCrashIcon} title="error:request_failed" />;

  return <ContentPlaceholder icon={isOnline ? FlameKindlingIcon : WifiOffIcon} title={isOnline ? 'error:no_user_found' : 'c:offline.text'} />;
}

export function UserSheetHandler() {
  const { t } = useTranslation();

  useUrlSheet({
    searchParamKey: 'userSheetId',
    renderContent: (id, organizationId) => <UserSheet id={id} organizationId={organizationId} />,
    // The title names the sheet for assistive technology; the profile shows the user's own name as its heading.
    options: { side: 'right', title: t('c:profile'), titleHidden: true, className: tw('max-w-full p-0 lg:max-w-4xl') },
  });

  return null;
}
