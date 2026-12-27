// review:unreviewed

import { randomUUID } from 'node:crypto';
import { appConfig } from 'shared';
import { sleep } from 'shared/utils/sleep';
import { env } from '#/env';
import { mailer } from '#/lib/mailer';
import { fetchEncryption, join, joinedRooms, type MatrixBot, send, whoami } from '#/lib/matrix';
import { currentRequestDetails } from '#/lib/request-details';
import { log } from '#/utils/logger';
import { type DeliveryNoteStatic, type MatrixMessageContent, renderChatText } from '../../emails/chat-text';
import { emailI18n } from '../../emails/email-i18n';
import type { EmailTemplateDef } from '../../emails/types';

const maxTries = 3;
// Retry delays before the 2nd and 3rd attempts unless a 429 specifies its own wait.
const retryWaitsMs = [1000, 3000];
// Longer 429 delays fall back to email immediately for faster operator notification.
const maxRetryAfterMs = 10_000;

interface SystemRoom {
  bot: MatrixBot;
  roomId: string;
}

const systemRoom = (): SystemRoom | null => {
  const { matrix } = appConfig;
  const accessToken = env.MATRIX_ACCESS_TOKEN;
  return matrix && accessToken ? { bot: { homeserverUrl: matrix.homeserverUrl, accessToken }, roomId: matrix.systemRoomId } : null;
};

// Remembered for the process once the room took the bot: a later 403 on a send joins again.
let connected = false;

/**
 * Joins the bot to the room, accepting its invite, and checks that the room has no encryption.
 * @returns Null when the room takes messages, or the reason it does not: an `errcode` of `lib/matrix`, or `encrypted`.
 */
async function connect({ bot, roomId }: SystemRoom): Promise<string | null> {
  if (connected) return null;

  const rooms = await joinedRooms(bot);
  if (!rooms.ok) return rooms.errcode;
  if (!rooms.data.joined_rooms.includes(roomId)) {
    const joined = await join(bot, roomId);
    if (!joined.ok) return joined.errcode;
  }

  const encryption = await fetchEncryption(bot, roomId);
  if (!encryption.ok) return encryption.errcode;
  if (encryption.data) return 'encrypted';

  connected = true;
  return null;
}

/**
 * Posts one message. Every try carries the same transaction id: the room never shows the message twice.
 * @returns Null once the room took the message, or the reason it did not.
 */
async function post(room: SystemRoom, content: MatrixMessageContent): Promise<string | null> {
  const rejected = await connect(room);
  if (rejected) return rejected;

  const { bot, roomId } = room;
  const txnId = randomUUID();
  let rejoined = false;

  for (let attempt = 1; ; attempt++) {
    const sent = await send(bot, roomId, txnId, content);
    if (sent.ok) return null;

    // The spec has no error for a sender outside the room: any 403 is read as "removed".
    if (sent.status === 403 && !rejoined) {
      rejoined = true;
      if (!(await join(bot, roomId)).ok) return sent.errcode;
      continue;
    }

    const retryable = sent.status === null || sent.status === 429 || sent.status >= 500;
    const wait = sent.retryAfterMs ?? retryWaitsMs[attempt - 1];
    if (!retryable || attempt >= maxTries || wait > maxRetryAfterMs) return sent.errcode;
    await sleep(wait);
  }
}

/**
 * Tells the operator in the system room, or emails `company.email` when there is no room, no chat text or a failed post.
 * @throws What the mailer throws when the email fails too.
 */
export async function sendToSystemRoom<TStatic extends DeliveryNoteStatic>(
  template: EmailTemplateDef<TStatic>,
  statics: NoInfer<TStatic>,
  replyTo?: string,
): Promise<void> {
  const lng = appConfig.defaultLanguageCode;
  const sendEmail = (emailStatics: TStatic) => mailer.sendEmails(template, emailStatics, [{ email: appConfig.company.email, lng }], replyTo);

  const room = systemRoom();
  const { chat } = template;
  if (!room || !chat) return sendEmail(statics);

  let reason: string | null;
  try {
    reason = await post(room, renderChatText(chat(lng, statics, await currentRequestDetails())));
  } catch (err) {
    // A fault in a chat text never costs the operator the message.
    log.error('System room message failed', { err });
    reason = 'error';
  }
  if (!reason) return;

  log.warn('System room send failed', { reason, fallback: 'email' });
  await sendEmail({ ...statics, deliveryNote: emailI18n.t('backend:email.delivery_note', { reason, lng }) });
}

/** Connects at boot, logging early whether the room takes messages; never throws. */
export async function connectSystemRoom(): Promise<void> {
  const room = systemRoom();
  if (!room) return;

  const reason = await connect(room);
  if (reason) {
    log.warn('System room not connected', { reason });
    return;
  }
  const account = await whoami(room.bot);
  log.info(`System room connected${account.ok ? ` as ${account.data.user_id}` : ''}`);
}
