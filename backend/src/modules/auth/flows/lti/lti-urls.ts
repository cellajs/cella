// review:unreviewed

import { appConfig } from 'shared';

/** What an organization admin pastes into a platform to register the app there, once. */
export const ltiRegistrationUrl = (rawToken: string) => `${appConfig.apiAuthUrl}/lti/register?link=${rawToken}`;

/** The key set of one LTI connection, which verifies its client assertions. */
export const ltiKeySetUrl = (connectionId: string) => `${appConfig.apiAuthUrl}/lti/connections/${connectionId}/jwks`;

/** Where a platform starts a launch. */
export const ltiLoginUrl = () => `${appConfig.apiAuthUrl}/lti/login`;

/** Where a platform posts a launch: the one `redirect_uri` the app registers. */
export const ltiLaunchUrl = () => `${appConfig.apiAuthUrl}/lti/launch`;

/** Where the launch page posts the launch back from the frame. */
export const ltiFinishUrl = () => `${appConfig.apiAuthUrl}/lti/finish`;
