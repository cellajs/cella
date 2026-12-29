// review:unreviewed

import { beforeEach, describe, expect, it, vi } from 'vitest';

/** What `/me` returns: the user this browser's cookies identify. */
const server = vi.hoisted(() => ({ me: null as unknown }));
const endSession = vi.hoisted(() => vi.fn(async () => {}));
const dropPushSubscription = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('sdk', () => ({ getMe: vi.fn(async () => server.me) }));
vi.mock('~/modules/auth/sign-out/end-session', () => ({ endSession }));
vi.mock('~/modules/notification/use-push-subscription', () => ({ dropPushSubscription }));
// The store follows the user's language; no translations are loaded here.
vi.mock('i18next', () => ({ default: { language: 'en', changeLanguage: vi.fn() } }));
vi.mock('~/env', () => ({ isDebugMode: false }));

const { userStore } = await import('~/modules/user/user-store');
const { fetchAndSetMe } = await import('~/modules/me/fetch-and-set-me');

const person = (id: string, name: string) => ({ id, name, slug: id, thumbnailUrl: null, email: `${id}@example.test`, languageCode: 'en' });
const first = person('user-1', 'Ada First');
const second = person('user-2', 'Uma Second');

const state = () => userStore.getState();
const lastUserOf = ({ id, email }: typeof first) => ({ id, email });

describe('who this browser is, as /me returns it', () => {
  beforeEach(() => {
    state().reset();
    endSession.mockClear();
    dropPushSubscription.mockClear();
  });

  it("must not hand one account's caches to another: /me identifying another user than the current one ends the session as replaced", async () => {
    server.me = { user: first, isSystemAdmin: false };
    await fetchAndSetMe();
    expect(state()).toMatchObject({ user: first, lastUser: lastUserOf(first) });
    expect(endSession).not.toHaveBeenCalled();

    server.me = { user: second, isSystemAdmin: false };
    await fetchAndSetMe();

    expect(endSession).toHaveBeenCalledExactlyOnceWith('replaced');
    expect(state()).toMatchObject({ user: first, lastUser: lastUserOf(first) });
  });

  it("must not leave the last user's pushes to the next user of the browser, and keeps them for the same user", async () => {
    server.me = { user: first, isSystemAdmin: false };
    await fetchAndSetMe();
    // The session expired: the user is gone from the store, who it was is kept.
    userStore.setState({ user: null });
    await fetchAndSetMe();
    expect(dropPushSubscription).not.toHaveBeenCalled();

    userStore.setState({ user: null });
    server.me = { user: second, isSystemAdmin: false };
    await fetchAndSetMe();

    expect(dropPushSubscription).toHaveBeenCalledOnce();
    expect(state()).toMatchObject({ user: second, lastUser: lastUserOf(second) });
  });
});
