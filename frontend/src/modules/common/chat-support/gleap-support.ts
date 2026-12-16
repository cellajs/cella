// review:unreviewed

import Gleap from 'gleap';
import { useEffect } from 'react';
import type { User } from 'sdk';
import { appConfig } from 'shared';
import '~/modules/common/chat-support/gleap-style.css';
import { userStore } from '~/modules/user/user-store';

declare global {
  interface Window {
    Gleap?: typeof Gleap;
  }
}

/** Hides Gleap's own button: the app's support buttons open the widget. */
function initGleap() {
  Gleap.initialize(appConfig.gleapToken);
  Gleap.showFeedbackButton(false);
}

function setGleapUser(user: User) {
  if (!window.Gleap) return;

  window.Gleap.setLanguage(user.languageCode);

  const contact = { email: user.email ?? undefined, name: user.name };
  if (window.Gleap.isUserIdentified()) window.Gleap.updateContact(contact);
  else window.Gleap.identify(user.id, { ...contact, createdAt: new Date(user.createdAt) });
}

/** `ChatSupport` leaves this component out offline and on any route whose address holds a secret. */
export function GleapSupport() {
  useEffect(() => {
    initGleap();
    window.Gleap = Gleap;

    const { user } = userStore.getState();
    if (user && !Gleap.isUserIdentified()) setGleapUser(user);

    const unsubscribe = userStore.subscribe(({ user }) => {
      if (user) return setGleapUser(user);

      window.Gleap?.clearIdentity();
    });

    return () => {
      unsubscribe();
      window.Gleap?.destroy();
      window.Gleap = undefined;
    };
  }, []);

  return null;
}
