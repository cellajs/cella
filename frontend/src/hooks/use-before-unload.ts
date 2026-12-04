import { useEffect } from 'react';
import { appConfig } from 'shared';
import { useEventListener } from '~/hooks/use-event-listener';
import { blockIdleTakeover } from '~/utils/idle-takeover';

const message = 'You have unsaved changes. Are you sure you want to leave?';

/** A `beforeunload` listener that asks before the page goes; dev mode only logs. */
export function warnBeforeUnload(event: BeforeUnloadEvent) {
  if (appConfig.mode === 'development') return console.info('Beforeunload warning is triggered but not shown in dev mode.');

  event.preventDefault();
  event.returnValue = message;
}

/** Warns before leaving with unsaved changes, and keeps a waiting release from taking over by itself while they last. */
export const useBeforeUnload = (isChanged: boolean) => {
  useEventListener('beforeunload', warnBeforeUnload, { enabled: isChanged });
  // What asks before the page goes also blocks the reload nobody asked for.
  useEffect(() => (isChanged ? blockIdleTakeover() : undefined), [isChanged]);
};
