import { appConfig } from 'shared';
import { embeddedHandoffKey } from 'shared/embedded-session';

/** Whether an LTI platform shows this document in its frame. Fixed at load, before any store or database opens. */
export const isEmbedded = typeof location !== 'undefined' && location.pathname.startsWith('/embed/');

/** Prefix of storage, database, lock and `BroadcastChannel` names: an embedded frame can share its origin with a tab of another session. */
export const sharedNamePrefix = isEmbedded ? `embedded-${appConfig.slug}` : appConfig.slug;

/** Keeps the code out of history and reloads. Navigation timing still holds the first address, which `scrubUrl` redacts in telemetry. */
const takeHandoffCode = () => {
  const code = new URLSearchParams(location.hash.slice(1)).get(embeddedHandoffKey);
  if (code) history.replaceState(history.state, '', `${location.pathname}${location.search}`);
  return code;
};

let handoffCode = isEmbedded ? takeHandoffCode() : null;

/** Memory only: another app frame on the platform's page shares this document's storage and cookies. A reload needs a new launch. */
let sessionToken: string | null = null;

export const embeddedSessionToken = () => sessionToken ?? '';

export const takeEmbeddedHandoffCode = () => {
  const code = handoffCode;
  handoffCode = null;
  return code;
};

export const keepEmbeddedSessionToken = (token: string) => {
  sessionToken = token;
};
