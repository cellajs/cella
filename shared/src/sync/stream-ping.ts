/**
 * What a ping of the stream says while CDC has read nothing for a minute; any other ping is empty. The API writes it
 * and the client compares against it.
 */
export const cdcAwayPing = 'worker_away';
