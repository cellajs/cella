// review status:unreviewed

import type { MeAuth } from 'sdk';

export type Session = MeAuth['sessions'][number];
export type Passkey = MeAuth['passkeys'][number];
