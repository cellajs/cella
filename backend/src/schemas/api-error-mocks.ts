// review:unreviewed

/** Per documented status, an error type and the `title`, `detail` and extra members `AppError` gives that type. */
const errorTexts = {
  400: { type: 'invalid_request', title: "Something's missing or wrong", detail: 'Check what you entered and try again.' },
  401: { type: 'unauthorized', title: 'Not signed in', detail: 'Sign in to continue.' },
  403: { type: 'forbidden', title: 'No access', detail: "You don't have permission to do this." },
  404: { type: 'not_found', title: 'Not found', detail: 'This resource does not exist or has been deleted.' },
  409: { type: 'user_mismatch', title: 'Signed in as someone else', detail: 'This link is for another account. Sign out, then open it again.' },
  412: {
    type: 'precondition_failed',
    title: 'Changed since it was loaded',
    detail: 'Someone saved a change since this was loaded. Load it again, then retry.',
  },
  413: { type: 'body_too_large', title: 'Too large to save', detail: 'Shorten it or split it up.' },
  415: { type: 'invalid_request', title: "Something's missing or wrong", detail: 'Unsupported Media Type' },
  429: { type: 'too_many_requests', title: 'Too many attempts', detail: 'Wait a moment, then try again.', retryAfter: 30 },
  503: {
    type: 'service_unavailable',
    title: 'Service unavailable',
    detail: 'Service temporarily unavailable, please retry',
    severity: 'error' as const,
    retryAfter: 1,
  },
};

/** The response body of `AppError(status, <its type>)`, at `warn` unless the entry specifies a severity. */
export const mockApiError = (status: keyof typeof errorTexts = 400) => {
  const { type, title, detail, ...members } = errorTexts[status];
  return {
    type,
    title,
    status,
    detail,
    instance: 'f3a1c2d4-5b6e-4f70-8a9b-0c1d2e3f4a5b',
    severity: 'warn' as const,
    timestamp: '2025-01-01T12:00:00.000Z',
    ...members,
  };
};
