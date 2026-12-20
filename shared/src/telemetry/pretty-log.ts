// review:unreviewed

import { styleText } from 'node:util';
import type pino from 'pino';
import { isRecord } from '../utils/as-record.ts';
import { parseJson } from '../utils/parse-json.ts';

/** How a development console prints a record: `message` builds the whole text, and the record's other fields stay out. */
export interface PrettyLogOptions {
  message?: (record: Record<string, unknown>) => string;
}

type LevelColor = 'gray' | 'blue' | 'green' | 'yellow' | 'red' | 'magenta';
const levelColors: Partial<Record<string, LevelColor>> = {
  TRACE: 'gray',
  DEBUG: 'blue',
  INFO: 'green',
  WARN: 'yellow',
  ERROR: 'red',
  FATAL: 'magenta',
};
// With an OTel sink, pino keeps the level a number.
const levelNames: Partial<Record<number, string>> = { 10: 'TRACE', 20: 'DEBUG', 30: 'INFO', 40: 'WARN', 50: 'ERROR', 60: 'FATAL' };
const omittedKeys = new Set(['level', 'time', 'pid', 'hostname', 'msg', 'err', 'error']);
const errorKeys = new Set(['type', 'name', 'message', 'stack', 'cause']);

const clock = (time: number) => `${new Date(time).toTimeString().slice(0, 8)}.${String(time % 1000).padStart(3, '0')}`;

/** The fields of `record` outside `omitted` as one JSON object after a space, or nothing. */
const fieldsText = (record: Record<string, unknown>, omitted: Set<string>) => {
  const fields = Object.entries(record).filter(([key, value]) => !omitted.has(key) && value !== undefined);
  return fields.length ? ` ${JSON.stringify(Object.fromEntries(fields))}` : '';
};

/** An error node of the serializer as its stack and other fields (a pg error's `code`), each cause indented below it. */
const errorText = (error: unknown, label = ''): string => {
  if (!isRecord(error)) return '';
  const [head, ...frames] = (typeof error.stack === 'string' ? error.stack : String(error.message)).split('\n');
  const lines = [`${label}${head}${fieldsText(error, errorKeys)}`, ...frames];
  return `\n    ${lines.join('\n    ')}${errorText(error.cause, 'cause: ')}`;
};

/** A pino destination for a development console: time, level, message and the other fields on one line, an error's stacks below. */
export const prettyLogStream = ({ message }: PrettyLogOptions = {}): pino.DestinationStream => ({
  write(line) {
    const record = parseJson(line);
    if (!isRecord(record)) {
      process.stdout.write(line);
      return;
    }
    const level = typeof record.level === 'number' ? (levelNames[record.level] ?? String(record.level)) : String(record.level);
    const text = message?.(record) ?? `${record.msg ?? ''}${fieldsText(record, omittedKeys)}`;
    const time = styleText('dim', `[${clock(Number(record.time))}]`);
    process.stdout.write(`${time} ${styleText(levelColors[level] ?? 'white', level)}: ${text}${errorText(record.err ?? record.error)}\n`);
  },
});
