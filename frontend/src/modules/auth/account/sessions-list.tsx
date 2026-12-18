// review:unreviewed

import { onlineManager, useSuspenseQuery } from '@tanstack/react-query';
import { LogOutIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { meAuthQueryOptions, useRevokeSessionsMutation } from '~/modules/auth/account/query';
import { isActiveSession, SessionTile, sessionEndedAt } from '~/modules/auth/account/session-tile';
import type { Session } from '~/modules/auth/account/types';
import { ExpandableList } from '~/modules/common/expandable-list';
import { TileListHeading } from '~/modules/common/expandable-tile';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { Accordion } from '~/modules/ui/accordion';
import { Button } from '~/modules/ui/button';

/** The newest session of each new browser but the one in use: its older sessions would repeat the badge. */
const newDeviceSessionIds = (sessions: Session[], currentDeviceHash: string | null) => {
  const newestByDevice = new Map<string, Session>();
  for (const session of sessions) {
    const { deviceIdHash } = session;
    if (!session.newDevice || deviceIdHash === null || deviceIdHash === currentDeviceHash) continue;
    const newest = newestByDevice.get(deviceIdHash);
    if (!newest || session.createdAt > newest.createdAt) newestByDevice.set(deviceIdHash, session);
  }
  return new Set([...newestByDevice.values()].map(({ id }) => id));
};

export function SessionsList() {
  const { t } = useTranslation();

  const allSessions = useSuspenseQuery(meAuthQueryOptions()).data.sessions;

  const activeSessions = allSessions.filter(isActiveSession);
  const revocable = activeSessions.filter((session) => !session.current);

  const currentDeviceHash = activeSessions.find((session) => session.current)?.deviceIdHash ?? null;
  const isCurrentDevice = (session: Session) => !session.current && session.deviceIdHash !== null && session.deviceIdHash === currentDeviceHash;
  const rank = (session: Session) => (session.current ? 0 : isCurrentDevice(session) ? 1 : 2);
  const sessions = activeSessions.sort((a, b) => rank(a) - rank(b));
  const newDeviceIds = newDeviceSessionIds(allSessions, currentDeviceHash);

  // Revoked and expired sessions of the last 30 days.
  const endedAt = (session: Session) => new Date(sessionEndedAt(session)).getTime();
  const history = allSessions.filter((session) => !isActiveSession(session)).sort((a, b) => endedAt(b) - endedAt(a));

  const { mutate: revoke, isPending, variables } = useRevokeSessionsMutation();

  const handleRevoke = (ids: string[]) => {
    if (!onlineManager.isOnline()) return toastOffline();
    revoke(ids);
  };

  return (
    <Accordion>
      <TileListHeading title={t('c:active')} count={sessions.length}>
        {revocable.length > 0 && (
          <Button
            className="-mr-2"
            variant="ghost"
            size="sm"
            loading={isPending && variables?.length === revocable.length}
            onClick={() => handleRevoke(revocable.map((session) => session.id))}
          >
            <LogOutIcon />
            {t('c:sign_out_others')}
          </Button>
        )}
      </TileListHeading>
      <div className="mt-2 flex flex-col gap-2">
        <ExpandableList
          items={sessions}
          renderItem={(session) => (
            <SessionTile
              session={session}
              isCurrentDevice={isCurrentDevice(session)}
              showNewDevice={newDeviceIds.has(session.id)}
              onRevoke={handleRevoke}
              loading={isPending && variables?.includes(session.id)}
            />
          )}
          initialDisplayCount={3}
        />
      </div>
      {history.length > 0 && (
        <>
          <TileListHeading className="mt-6 mb-3" title={t('c:ended')} count={history.length} />
          <div className="flex flex-col gap-2">
            <ExpandableList
              items={history}
              renderItem={(session) => <SessionTile session={session} showNewDevice={newDeviceIds.has(session.id)} />}
              initialDisplayCount={2}
            />
          </div>
        </>
      )}
    </Accordion>
  );
}
