// review:unreviewed

/** RFC 2606 reserves `.invalid`: an anonymous account's placeholder address resolves nowhere. */
const anonymousAddressDomain = 'anonymous.invalid';

/** The placeholder address of the anonymous account `id`. */
export const anonymousAddressOf = (id: string) => `${id}@${anonymousAddressDomain}`;

/** Whether `email` is the placeholder address of an anonymous account, a demo's or an LTI launch's; CDC imports it. */
export const isAnonymousAddress = (email: string) => email.endsWith(`@${anonymousAddressDomain}`);
