// review:unreviewed

import type { GetStepUpResponse } from 'sdk';
import { zGetStepUpResponse } from 'sdk/zod.gen';
import { ApiError } from '~/lib/api';

export type StepUpMethod = GetStepUpResponse['methods'][number];

export class StepUpDismissedError extends Error {
  constructor() {
    super('Step-up dismissed');
    this.name = 'StepUpDismissedError';
  }
}

const isStepUpRequired = (error: unknown): error is ApiError => error instanceof ApiError && error.type === 'step_up_required';

const stepUpMethod = zGetStepUpResponse.shape.methods.element;

/** The error's methods this build knows; one a newer server adds is dropped. */
const methodsOf = (error: ApiError): StepUpMethod[] => {
  const methods = error.methods;
  return Array.isArray(methods) ? methods.filter((method): method is StepUpMethod => stepUpMethod.safeParse(method).success) : [];
};

export const retryAfterStepUp = async <T>(request: () => Promise<T>, stepUp: (methods: StepUpMethod[]) => Promise<void>): Promise<T> => {
  try {
    return await request();
  } catch (error) {
    if (!isStepUpRequired(error)) throw error;
    await stepUp(methodsOf(error));
    return request();
  }
};
