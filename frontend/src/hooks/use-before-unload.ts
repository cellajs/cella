// review:flipvanhaaren status:reviewed (2026-12-12, f06d335c)

import { useEffect } from 'react';
import { appConfig } from 'shared';
import { useEventListener } from '~/hooks/use-event-listener';
import { blockIdleTakeover } from '~/utils/idle-takeover';

const message = 'You have unsaved changes. Are you sure you want to leave?';

export function warnBeforeUnload(event: BeforeUnloadEvent) {
  if (appConfig.mode === 'development') return console.info('Beforeunload warning is triggered but not shown in dev mode.');

  event.preventDefault();
  event.returnValue = message;
}

/** Also keeps a waiting release from taking over by itself while changes are unsaved. */
export const useBeforeUnload = (isChanged: boolean) => {
  useEventListener('beforeunload', warnBeforeUnload, { enabled: isChanged });
  useEffect(() => (isChanged ? blockIdleTakeover() : undefined), [isChanged]);
};
