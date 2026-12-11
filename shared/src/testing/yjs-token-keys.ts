// review status:unreviewed

import { yjsTokenPublicKey } from '../documents/yjs-token.ts';

/** The backend's `YJS_TOKEN_PRIVATE_KEY` in test runs; the Yjs relay reads only its public half. */
export const testYjsTokenKeyMaterial = 'test-yjs-token-key-material-min-32-chars';

/** The Yjs relay's `YJS_TOKEN_PUBLIC_KEY` in test runs. */
export const testYjsTokenPublicKey = yjsTokenPublicKey(testYjsTokenKeyMaterial);
