// review:unreviewed

import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '~/lib/api';
import { retryAfterStepUp, StepUpDismissedError } from '~/modules/auth/step-up/step-up-retry';

const stepUpRequired = () => new ApiError({ status: 403, type: 'step_up_required', methods: ['totp'] });

describe('retryAfterStepUp', () => {
  it('never retries a request whose step-up the user dismissed', async () => {
    const request = vi.fn().mockRejectedValue(stepUpRequired());
    const stepUp = vi.fn().mockRejectedValue(new StepUpDismissedError());

    await expect(retryAfterStepUp(request, stepUp)).rejects.toBeInstanceOf(StepUpDismissedError);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
