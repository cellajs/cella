// review:unreviewed

import { appConfig } from 'shared';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { sendToSystemRoom } from '#/lib/system-room';
import { submissionReceivedEmail } from '../../emails';
import { emailsTo, sentEmails } from '../../tests/helpers';

// Set ahead of every import: the env is read when the first module imports it.
const token = vi.hoisted(() => {
  process.env.MATRIX_ACCESS_TOKEN = 'test-matrix-token';
  return process.env.MATRIX_ACCESS_TOKEN;
});
const roomId = '!system:matrix.test';
appConfig.matrix = { homeserverUrl: 'https://matrix.test', systemRoomId: roomId };

const submission = { kind: 'contact' as const, email: 'anna@school.example', subject: 'Contact message' };
const stubbedFetch = vi.mocked(fetch).getMockImplementation();

interface SendCall {
  url: string;
  authorization: string | null;
  content: Record<string, unknown>;
}

/** A homeserver whose bot is in an unencrypted room and that responds to every send with `sendResponse`. */
const homeserver = (sendResponse: () => Response) => {
  const sends: SendCall[] = [];
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/joined_rooms')) return Response.json({ joined_rooms: [roomId] });
    if (url.endsWith('/state/m.room.encryption')) return Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 });
    sends.push({
      url,
      authorization: new Headers(init?.headers).get('authorization'),
      content: JSON.parse(String(init?.body)) as SendCall['content'],
    });
    return sendResponse();
  });
  return sends;
};

afterEach(() => {
  if (stubbedFetch) vi.mocked(fetch).mockImplementation(stubbedFetch);
});

afterAll(() => {
  delete process.env.MATRIX_ACCESS_TOKEN;
});

describe('sendToSystemRoom', () => {
  it('posts typed markup as text, mentions no one, keeps the token out of the URL and sends no email', async () => {
    const sends = homeserver(() => Response.json({ event_id: '$event' }));
    const message = '<script>alert(1)</script> <a href="https://evil.example">click</a> @room';

    await sendToSystemRoom(submissionReceivedEmail, { ...submission, message }, submission.email);

    expect(sends).toHaveLength(1);
    const [{ url, authorization, content }] = sends;
    expect(url).not.toContain(token);
    expect(authorization).toBe(`Bearer ${token}`);
    expect(content.msgtype).toBe('m.text');
    expect(content['m.mentions']).toEqual({});
    expect(content.formatted_body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(content.formatted_body).not.toContain('<script');
    expect(content.formatted_body).not.toContain('href="https://evil.example"');
    expect(sentEmails()).toHaveLength(0);
  });

  it('emails the message with the reason when the homeserver rejects the token', async () => {
    const sends = homeserver(() => Response.json({ errcode: 'M_UNKNOWN_TOKEN' }, { status: 401 }));

    await sendToSystemRoom(submissionReceivedEmail, { ...submission, message: 'Hello' }, submission.email);

    // A rejected token is no reason to try again.
    expect(sends).toHaveLength(1);
    const emails = emailsTo(appConfig.company.email);
    expect(emails).toHaveLength(1);
    expect(emails[0].statics.deliveryNote).toContain('M_UNKNOWN_TOKEN');
  });
});
