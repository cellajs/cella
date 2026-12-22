// review:unreviewed

import { appConfig } from 'shared';

/**
 * The label a platform shows on the app's launch link, such as a course tab or an LMS course navigation link.
 * Registered once with the LTI tool's resource link message. Default: the app's name.
 */
export const ltiLinkLabel = () => appConfig.name;
