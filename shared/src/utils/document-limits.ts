import { nestsTooDeep } from './nests-too-deep.ts';

/**
 * The request bytes (`documentRequestBytes`) of a description the app writes itself: the editor's "Put in", a merge, a
 * combine. It keeps the description under the 1,000,000 characters the server takes (`maxLength.html`) and leaves
 * room in the 1 MiB request body (`maxBodySize`) for the request's other fields and for edits made at the same time.
 */
export const maxDocumentRequestBytes = 900_000;

/** The UTF-8 bytes of a document's JSON as a JSON string inside a request body, without its quotes; never fewer than its characters. */
export const documentRequestBytes = (json: string): number => new TextEncoder().encode(JSON.stringify(json)).length - 2;

/**
 * Why the app would not write a document's JSON: past `maxDocumentRequestBytes`, or nested past the bracket bound the
 * server takes (`nestsTooDeep`).
 * @returns Null for a document that fits.
 */
export const documentLimitExceeded = (json: string): 'too_large' | 'too_deep' | null =>
  documentRequestBytes(json) > maxDocumentRequestBytes ? 'too_large' : nestsTooDeep(json) ? 'too_deep' : null;
