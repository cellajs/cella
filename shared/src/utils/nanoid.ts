// review:reviewed

import { customAlphabet } from 'nanoid';

/** Characters of a nanoid and of a link code. The link code column default holds the string: a change needs a migration. */
export const nanoidAlphabet = '0123456789abcdefghijklmnopqrstuvwxyz';

/** 24 characters by default. */
export const nanoid = customAlphabet(nanoidAlphabet, 24);
