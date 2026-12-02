import { appConfig } from 'shared';
import { useEventListener } from '~/hooks/use-event-listener';

const message = 'You have unsaved changes. Are you sure you want to leave?';

/** A `beforeunload` listener that asks before the page goes; dev mode only logs. */
export function warnBeforeUnload(event: BeforeUnloadEvent) {
  if (appConfig.mode === 'development') return console.info('Beforeunload warning is triggered but not shown in dev mode.');

  event.preventDefault();
  event.returnValue = message;
}

/** Warns before leaving with unsaved changes. */
export const useBeforeUnload = (isChanged: boolean) => {
  useEventListener('beforeunload', warnBeforeUnload, { enabled: isChanged });
};
