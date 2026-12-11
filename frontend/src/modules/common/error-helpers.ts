// review status:unreviewed

import i18n from 'i18next';
import type { RefObject } from 'react';
import { ApiError } from '~/lib/api';
import { contactFormHandler } from '~/modules/common/contact-form/contact-form-handler';

export const askForHelp = (ref: RefObject<HTMLButtonElement | null>) => {
  if (!window.Gleap) return contactFormHandler(ref);
  window.Gleap.openConversations();
};

/** Severity `info`: a path that matches nothing leaves nothing to reload or report. */
export const pageNotFoundError = () =>
  new ApiError({ type: 'page_not_found', severity: 'info', status: 404, detail: i18n.t('error:page_not_found.text') });
