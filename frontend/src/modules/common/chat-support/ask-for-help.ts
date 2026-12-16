// review:unreviewed

import type { Language } from 'shared';
import { openContactDialog } from '~/modules/common/contact-form/open-contact-dialog';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';

/** Opens the support chat, or the contact form while the chat is not loaded. */
export const askForHelp = (triggerRef: TriggerRef) => {
  if (!window.Gleap) return openContactDialog(triggerRef);
  window.Gleap.openConversations();
};

export const setChatLanguage = (code: Language) => window.Gleap?.setLanguage(code);
