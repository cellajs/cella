// review:unreviewed

import { nanoid } from 'shared/utils/nanoid';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSession } from '#/modules/auth/core/sessions/operations/create-session';
import { signUpUser } from '../fixtures';
import { createTestUser, sessionsOf } from '../helpers';
import { clearDatabase } from '../test-utils';

vi.mock('#/modules/auth/core/devices/operations/record-device', () => ({
  recordDevice: vi.fn().mockRejectedValue(new Error('devices table unavailable')),
}));

afterEach(async () => await clearDatabase());

describe('sign-in when recording the device fails', () => {
  it('still creates the session and reports no new device', async () => {
    const user = await createTestUser(signUpUser.email);
    const context = {
      rawIp: null,
      regionCode: null,
      asn: null,
      asnName: null,
      device: { name: null, type: 'desktop' as const, os: null, osVersion: null, browser: null },
      deviceId: nanoid(24),
    };

    const { newDevice } = await createSession(user, context, 'passkey');

    expect(newDevice).toBeNull();
    expect(await sessionsOf(user.id)).toHaveLength(1);
  });
});
