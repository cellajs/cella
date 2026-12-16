// review:reviewed by:flipvanhaaren (2026-12-12, f06d335c)

import { useEffect } from 'react';
import { appConfig } from 'shared';
import { blockIdleTakeover } from '~/service-worker/idle-takeover';

const message = 'You have unsaved changes. Are you sure you want to leave?';

function warnBeforeUnload(event: BeforeUnloadEvent) {
  if (appConfig.mode === 'development') return console.info('Beforeunload warning is triggered but not shown in dev mode.');

  event.preventDefault();
  event.returnValue = message;
}

let holds = 0;

/** For work a reload would lose: the browser asks before a reload or tab close, and a waiting release does not take over, until the returned function runs. */
export function holdUnload(): () => void {
  if (holds++ === 0) window.addEventListener('beforeunload', warnBeforeUnload);
  const unblockTakeover = blockIdleTakeover();
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    unblockTakeover();
    if (--holds === 0) window.removeEventListener('beforeunload', warnBeforeUnload);
  };
}

export const useBeforeUnload = (isChanged: boolean) => {
  useEffect(() => (isChanged ? holdUnload() : undefined), [isChanged]);
};
