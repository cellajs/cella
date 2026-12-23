// review:unreviewed

import { context, logs, propagation, trace } from '@opentelemetry/api';
import type { ReadableLogRecord } from '@opentelemetry/sdk-logs';
import { createOtelSDK } from 'shared/telemetry/otel';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { env } from '#/env';
import { mailer } from '#/lib/mailer';
import { memberInviteEmail } from '../../emails/templates/member-invite';
import { collectingExporter, collectingLogExporter, memberRole, overrideConfig } from '../fixtures';

overrideConfig(env, { BREVO_API_KEY: 'test-brevo-key' });

describe("the mailer's records", () => {
  const records: ReadableLogRecord[] = [];
  const addresses = ['ada@example.com', 'grace@example.com', 'guest@demo.invalid', 'linus@example.com'];

  beforeAll(async () => {
    const otel = createOtelSDK({
      service: { name: 'test-api' },
      traceExporter: collectingExporter([]),
      logRecordExporter: collectingLogExporter(records),
    });
    otel.start();
    const statics = { senderName: 'John', entityName: 'Acme', role: memberRole };
    const recipient = (email: string) => ({ email, lng: 'en', name: 'Someone', memberInviteLink: 'https://app.example.test/invite' });
    // Brevo accepts the first send's batch and rejects the second's.
    const responses = [new Response(null, { status: 201 }), new Response('invalid sender', { status: 400 })];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => responses.shift() ?? new Response(null, { status: 201 })),
    );
    await mailer.sendEmails(memberInviteEmail, statics, addresses.slice(0, 3).map(recipient));
    await expect(mailer.sendEmails(memberInviteEmail, statics, [recipient(addresses[3])])).rejects.toThrow(AggregateError);
    await otel.shutdown();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    trace.disable();
    context.disable();
    propagation.disable();
    logs.disable();
  });

  // Contract: a monitor counts the mails Brevo accepted by template, and a record never carries a recipient.
  it('records each mail Brevo accepted under its template, and no address', () => {
    const sent = { eventName: 'email.sent', attributes: { template: 'member-invite', 'event.split_by': 'template' } };
    expect(records.map(({ eventName, attributes }) => ({ eventName, attributes }))).toEqual([sent, sent]);
    const texts = JSON.stringify(records.map(({ body, attributes }) => ({ body, attributes })));
    for (const address of addresses) expect(texts).not.toContain(address);
  });
});
