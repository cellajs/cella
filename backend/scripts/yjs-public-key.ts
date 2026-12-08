import { yjsTokenPublicKey } from 'shared/documents/yjs-token';
import { serviceSecret } from '#/env';

/**
 * Prints the `YJS_TOKEN_PUBLIC_KEY` that matches `YJS_TOKEN_PRIVATE_KEY`, for the Yjs relay's env.
 * The relay holds only this public half: it verifies editor tokens and never mints one.
 */
console.info(`YJS_TOKEN_PUBLIC_KEY=${yjsTokenPublicKey(serviceSecret('YJS_TOKEN_PRIVATE_KEY'))}`);
