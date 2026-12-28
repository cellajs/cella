// review:reviewed by:flipvanhaaren (2026-12-16, 5c16eb48)

import { appConfig } from 'shared';
import { embeddedHandoffKey } from 'shared/embedded-session';

/** Whether an LTI platform shows this document in its iframe. Fixed at load, before any store or database opens. */
export const isEmbedded = typeof location !== 'undefined' && location.pathname.startsWith('/embed/');

/** Keeps an embedded frame's user, cache, leader tab and messages apart from another session's tab on its origin. */
export const sharedNamePrefix = isEmbedded ? `embedded-${appConfig.slug}` : appConfig.slug;

/** Keeps the code out of history and reloads; `redactText` redacts the first address that navigation timing keeps. */
const takeHandoffCode = () => {
  const code = new URLSearchParams(location.hash.slice(1)).get(embeddedHandoffKey);
  if (code) history.replaceState(history.state, '', `${location.pathname}${location.search}`);
  return code;
};

let handoffCode = isEmbedded ? takeHandoffCode() : null;

/** Empty until the handoff. Memory only: another app frame on the platform's page shares this document's storage and cookies. */
let sessionSecret = '';

export const embeddedSessionSecret = () => sessionSecret;

export const takeEmbeddedHandoffCode = () => {
  const code = handoffCode;
  handoffCode = null;
  return code;
};

export const keepEmbeddedSessionSecret = (secret: string) => {
  sessionSecret = secret;
};
