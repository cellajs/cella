// review:unreviewed

import { eq } from 'drizzle-orm';
import { getMe, sendStepUpCode, stepUp } from 'sdk';
import type { SessionLostType } from 'shared/session-lost';
import { expect, vi } from 'vitest';
import { baseDb as db } from '#/db/db';
import type { StepUpProof } from '#/modules/auth/core/auth-methods';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { updateSessionSteppedUp } from '#/modules/auth/core/sessions/sessions-queries';
import { streamSubscriberManager } from '#/modules/entities/stream/subscriber-manager';
import { streamErrorSchema } from '#/schemas/stream-schemas';
import { generateHashedToken, hashToken } from '#/utils/hash-token';
import { defaultHeaders } from '../fixtures';
import { authCookie, CookieJar, cookiesAfter, expectRejection, insertTestSession, sentEmails, setCookiePair, type TestSessionOpts } from '../helpers';
import { createAppClient } from '../test-client';

export interface TestSession {
  id: string;
  cookie: string;
  headers: Record<string, string>;
}

export const asSession = (id: string, cookie: string): TestSession => ({ id, cookie, headers: { ...defaultHeaders, Cookie: cookie } });

/** An active session row of a sign-in that proved no factor (a magic link), and the signed cookie that presents it. */
export async function insertSession(user: { id: string }, opts: TestSessionOpts = {}): Promise<TestSession> {
  const { id, cookie } = await insertTestSession(user, { authMethod: 'magic', ...opts });
  return asSession(id, cookie);
}

/** A session signed in an hour ago, past the step-up window: its sign-in no longer proves the user present. */
export const insertStaleSession = (user: { id: string }) => insertSession(user, { ageMs: 60 * 60 * 1000 });

/** Stamps a session stepped up by `via` and returns the session with the step-up cookie the stamp counts with. */
export async function stampSteppedUp(user: { id: string }, session: TestSession, via: StepUpProof): Promise<TestSession> {
  const { raw, hash } = generateHashedToken();
  await updateSessionSteppedUp({ var: { db } }, { id: session.id, userId: user.id, via, secretHash: hash });
  return asSession(session.id, new CookieJar([session.cookie, authCookie('session-step-up', raw)]).header());
}

/** A stale session that then stepped up with `via`: only its stamp proves presence. */
export const insertSteppedUpSession = async (user: { id: string }, via: StepUpProof = 'totp') =>
  stampSteppedUp(user, await insertStaleSession(user), via);

/** Asks for the emailed step-up code from a session; returns the code the email carries. */
export async function askStepUpCode(session: TestSession) {
  const call = await createAppClient();
  expect((await call(sendStepUpCode, { headers: session.headers })).response.status).toBe(204);
  const code = sentEmails().at(-1)?.statics.code;
  if (typeof code !== 'string') throw new Error('The last email carries no step-up code');
  return code;
}

/** Gives the session's browser the cookies `response` set, a step-up cookie included. */
export const keepCookiesOf = (session: TestSession, response: Response) =>
  Object.assign(session, asSession(session.id, cookiesAfter(session.cookie, response)));

/** Steps up the session with the code emailed to it; the session's browser keeps the step-up cookie. */
export async function stepUpByEmail(session: TestSession) {
  const code = await askStepUpCode(session);
  const call = await createAppClient();
  const { response } = await call(stepUp, { body: { emailCode: code }, headers: session.headers });
  expect(response.status).toBe(204);
  keepCookiesOf(session, response);
}

const meWith = async (cookie: string) => (await createAppClient())(getMe, { headers: { ...defaultHeaders, Cookie: cookie } });

/** Warms the auth cache for a session: the next request hits the cached entry, not the database. */
export const warmSession = async ({ cookie }: { cookie: string }) => expect((await meWith(cookie)).response.status).toBe(200);

/** A browser holding `cookie` gets a 401 with `type`, an error type the client signs out on. */
export const expectSignedOut = async (cookie: string, type: SessionLostType) => expectRejection(await meWith(cookie), 401, type);

/** The session behind a cookie's token: a row stores the token's hash only. */
async function sessionIdFor(token: string) {
  const [row] = await db
    .select({ id: sessionsTable.id })
    .from(sessionsTable)
    .where(eq(sessionsTable.secretHash, hashToken(token)));
  if (!row) throw new Error('No session stores this token');
  return row.id;
}

/** The token inside a signed cookie pair: the sealed value is `<token>.<expiresAt>.<mac>`. */
const tokenOf = (pair: string) => decodeURIComponent(pair.slice(pair.indexOf('=') + 1)).split('.')[0];

/** The session whose cookie a response set. */
export async function sessionSetBy(response: Response): Promise<TestSession> {
  const pair = setCookiePair(response, 'session');
  return asSession(await sessionIdFor(tokenOf(pair)), pair);
}

export interface OpenStream {
  sessionId: string;
  /** The server-sent events so far, in arrival order, the keepalive `ping` events included. */
  events: { event: string; data: string }[];
  ended: () => boolean;
  cancel: () => Promise<void>;
}

const openStreams: OpenStream[] = [];

const subscribersOf = (userId: string) => streamSubscriberManager.getByTopic(`user:${userId}`);

/** Reads a stream response as the browser's EventSource does; `cancelOpenStreams` ends it. */
export function readStream(response: Response, sessionId: string): OpenStream {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const events: OpenStream['events'] = [];
  let buffer = '';
  let ended = false;

  void (async () => {
    for (;;) {
      const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
      if (done || !value) break;
      buffer += decoder.decode(value, { stream: true });
      for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
        const lines = buffer.slice(0, end).split('\n');
        buffer = buffer.slice(end + 2);
        const event = lines.find((line) => line.startsWith('event: '))?.slice('event: '.length);
        const data = lines.find((line) => line.startsWith('data: '))?.slice('data: '.length) ?? '';
        if (event) events.push({ event, data });
      }
    }
    ended = true;
  })();

  const stream = { sessionId, events, ended: () => ended, cancel: () => reader.cancel().catch(() => {}) };
  openStreams.push(stream);
  return stream;
}

/** Opens the stream with a session and waits until the server registered its subscriber. */
export async function openStream(userId: string, session: TestSession): Promise<OpenStream> {
  const { apiApp } = await import('#/routes');
  const response = await apiApp.request('http://localhost/me/stream', { headers: session.headers });
  expect(response.status).toBe(200);

  const stream = readStream(response, session.id);
  await vi.waitFor(() => expect(subscribersOf(userId).some((s) => s.sessionId === session.id)).toBe(true));
  return stream;
}

export interface UnreadStream {
  sessionId: string;
  /** Whether the server ended the response within `ms`, after the one event the server buffered. */
  endsWithin: (ms: number) => Promise<boolean>;
}

/** Opens the stream as a client that stopped reading: every write after the first event waits for a reader. */
export async function openUnreadStream(userId: string, session: TestSession): Promise<UnreadStream> {
  const { apiApp } = await import('#/routes');
  const response = await apiApp.request('http://localhost/me/stream', { headers: session.headers });
  expect(response.status).toBe(200);
  const body = response.body as ReadableStream<Uint8Array>;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;

  const cancel = () => (reader ? reader.cancel() : body.cancel()).catch(() => {});
  openStreams.push({ sessionId: session.id, events: [], ended: () => false, cancel });
  await vi.waitFor(() => expect(subscribersOf(userId).some((s) => s.sessionId === session.id)).toBe(true));

  const endsWithin = async (ms: number) => {
    reader ??= body.getReader();
    const draining = reader;
    const drained = (async () => {
      while (!(await draining.read()).done);
      return true;
    })();
    return Promise.race([drained, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);
  };
  return { sessionId: session.id, endsWithin };
}

/** Ends every stream a test opened, from the client side; call in `afterEach`. */
export const cancelOpenStreams = () => Promise.all(openStreams.splice(0).map((stream) => stream.cancel()));

/** The stream received exactly one error event with this code, and the server ended the response. */
export async function expectClosedWith(stream: OpenStream, code: string) {
  await vi.waitFor(() => expect(stream.ended()).toBe(true), { timeout: 2000 });
  const errors = stream.events.filter((e) => e.event === 'error');
  expect(errors.map((e) => streamErrorSchema.parse(JSON.parse(e.data)).code)).toEqual([code]);
}

/** The server still streams to this session: no error event, and its subscriber is still registered. */
export function expectStillOpen(userId: string, stream: OpenStream) {
  expect(stream.events.filter((e) => e.event === 'error')).toEqual([]);
  expect(subscribersOf(userId).some((s) => s.sessionId === stream.sessionId)).toBe(true);
}

/** The server let go of a stream its client stopped reading: unregistered, and the response ended. */
export async function expectReleased(userId: string, stream: UnreadStream) {
  await vi.waitFor(() => expect(subscribersOf(userId).some((s) => s.sessionId === stream.sessionId)).toBe(false));
  expect(await stream.endsWithin(3000)).toBe(true);
}
