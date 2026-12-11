// review status:unreviewed

import { linkOptions } from '@tanstack/react-router';
import { appConfig } from 'shared';

export const joinsWaitlist = appConfig.has.waitlist && !appConfig.has.selfRegistration;

/** @public */
export const signUpKey = joinsWaitlist ? 'c:waitlist_request' : 'c:sign_up';

/** @public */
export const signUpLink = linkOptions({ to: '/auth/authenticate', search: { waitlist: joinsWaitlist || undefined } });

/** @public `signUpLink` as a path, for a redirect outside the router. */
export const signUpPath = joinsWaitlist ? '/auth/authenticate?waitlist=true' : '/auth/authenticate';
