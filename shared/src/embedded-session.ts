// review:unreviewed

/** Holds the embedded session's token; even empty, the header makes the API read the embedded session and no other. */
export const embeddedSessionHeader = 'X-Embedded-Session';

/** Marks a request of an embedded page out of view, such as one its LTI platform loads ahead: the person is not using the app. */
export const pageHiddenHeader = 'X-Page-Hidden';

/** The same token as a query parameter, for a transport that sets no header of its own: the event stream. */
export const embeddedSessionParam = 'embeddedSession';

/** The address fragment key for the one-use code a finished LTI launch hands the embedded page. */
export const embeddedHandoffKey = 'handoff';
