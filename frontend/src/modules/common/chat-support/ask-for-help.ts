// review:unreviewed

import type { RefObject } from 'react';
import type { Language } from 'shared';
import { contactFormHandler } from '~/modules/common/contact-form/contact-form-handler';

/** Opens the support chat, or the contact form while the chat is not loaded. */
export const askForHelp = (ref: RefObject<HTMLButtonElement | null>) => {
  if (!window.Gleap) return contactFormHandler(ref);
  window.Gleap.openConversations();
};

export const setChatLanguage = (code: Language) => window.Gleap?.setLanguage(code);
