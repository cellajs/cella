// review:unreviewed

import { customAlphabet } from 'nanoid';

const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** 24 characters by default. */
export const nanoid = customAlphabet(alphabet, 24);
