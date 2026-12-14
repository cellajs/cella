// review:unreviewed

import type { ApiError } from 'sdk';
import { type Client, createClient, createConfig } from 'sdk/client';

interface AppLike {
  fetch: (req: Request) => Response | Promise<Response>;
}

/** SDK call result under throwOnError: false and responseStyle: 'fields'. */
export type TestResult<TData = unknown, TError = unknown> =
  | { data: TData; error: undefined; request: Request; response: Response }
  | { data: undefined; error: TError; request: Request; response: Response };

/** SDK client that calls Hono's in-process `app.fetch()`; no HTTP server. */
export function createTestClient(app: AppLike): Client {
  return createClient(
    createConfig({ baseUrl: 'http://localhost', fetch: ((req: Request | string | URL) => app.fetch(req as Request)) as typeof fetch }),
  );
}

// A generic SDK function fits only a parameter typed any.
type SdkFn = (opts: any) => Promise<unknown>;

/** The 2xx body an SDK function answers: `ThrowOnError` takes its constraint, which adds `undefined`. */
type SdkData<F extends SdkFn> = NonNullable<Awaited<ReturnType<F>>>;

/** Calls an SDK function through the test client, with throwOnError: false and responseStyle: 'fields'. */
export function sdk(client: Client) {
  return async <F extends SdkFn>(
    fn: F,
    opts: Omit<Parameters<F>[0], 'client' | 'throwOnError' | 'responseStyle'>,
  ): Promise<TestResult<SdkData<F>, ApiError>> =>
    fn({ ...opts, client, throwOnError: false, responseStyle: 'fields' }) as Promise<TestResult<SdkData<F>, ApiError>>;
}

/** The 2xx body of a call. A refusal, or an answer without a body, fails the test with its status and error body. */
export function dataOf<T>(result: TestResult<T>): T {
  if (result.data === undefined) throw new Error(`${result.response.status} ${JSON.stringify(result.error)}`);
  return result.data;
}

/** The route import is deferred so mocks are set up first. */
export async function createAppClient() {
  const { baseApp: app } = await import('#/routes');
  return sdk(createTestClient(app));
}
