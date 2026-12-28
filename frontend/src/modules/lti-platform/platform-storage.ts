// review:unreviewed

import { isRecord } from 'shared/utils/as-record';
import { frameRequestSubjects } from '~/lib/embedded-messages';

/** Values the framed LTI tool put, by origin and then by key; they last as long as the frame. */
export type PlatformStorage = Map<string, Map<string, string>>;

interface StorageMessageScope {
  frame: MessageEventSource | null;
  storage: PlatformStorage;
}

/** A reply to post to the frame, at the origin that asked. */
interface StorageReply {
  message: Record<string, unknown>;
  targetOrigin: string;
}

const storageSubjects = ['lti.capabilities', 'lti.put_data', 'lti.get_data'];

/** Limits per origin, never below the draft's 500 keys and 4096 bytes; a byte count sums keys and values in UTF-8. */
export const storageCapacity = { keys: 500, bytes: 64 * 1024, origins: 10 };

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).length;
const storedBytes = (values: Map<string, string>) => [...values].reduce((sum, [key, value]) => sum + byteLength(key) + byteLength(value), 0);

/**
 * Responds to the framed LTI tool per the 1EdTech LTI Client Side postMessages platform storage profile (drafts 0.1).
 * Only the frame's messages count, from any origin but `null`; each origin reads and writes its own values alone.
 */
export function replyToStorageMessage(event: Pick<MessageEvent, 'data' | 'origin' | 'source'>, scope: StorageMessageScope): StorageReply | null {
  const { data, origin, source } = event;
  if (!source || source !== scope.frame || origin === 'null' || !isRecord(data)) return null;
  const { subject, message_id: messageId } = data;
  if (typeof subject !== 'string' || !subject.startsWith('lti.') || subject.endsWith('.response')) return null;

  const reply = (fields: Record<string, unknown>): StorageReply => ({
    message: { subject: `${subject}.response`, message_id: messageId, ...fields },
    targetOrigin: origin,
  });
  const replyError = (code: string, message: string) => reply({ error: { code, message } });

  if (!storageSubjects.includes(subject)) return replyError('unsupported_subject', `${subject} is not supported`);
  if (typeof messageId !== 'string' && typeof messageId !== 'number') return replyError('bad_request', 'message_id is required');
  if (subject === 'lti.capabilities') {
    return reply({ supported_messages: [...storageSubjects, ...frameRequestSubjects].map((supported) => ({ subject: supported })) });
  }

  const { key, value } = data;
  if (typeof key !== 'string' || !key) return replyError('bad_request', 'key must be a non-empty string');
  const values = scope.storage.get(origin) ?? new Map<string, string>();

  if (subject === 'lti.get_data') {
    const stored = values.get(key);
    return stored === undefined ? replyError('key_not_found', 'There is no value stored for this key') : reply({ key, value: stored });
  }

  if (value === undefined || value === null || value === '') {
    values.delete(key);
    return reply({ key });
  }
  if (typeof value !== 'string') return replyError('bad_request', 'value must be a string');

  const exhausted = () => replyError('storage_exhaustion', 'This origin holds the most platform storage it may');
  // A string's UTF-8 length is at least its length: a pair past the capacity is rejected before anything encodes it.
  if (key.length + value.length > storageCapacity.bytes) return exhausted();
  const next = new Map(values).set(key, value);
  const originIsNew = !scope.storage.has(origin);
  if (
    next.size > storageCapacity.keys ||
    storedBytes(next) > storageCapacity.bytes ||
    (originIsNew && scope.storage.size >= storageCapacity.origins)
  ) {
    return exhausted();
  }
  scope.storage.set(origin, next);
  return reply({ key, value });
}
