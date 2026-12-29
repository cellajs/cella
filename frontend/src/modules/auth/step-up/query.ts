// review:unreviewed

import { useMutation } from '@tanstack/react-query';
import { getStepUp, type StepUpData, sendStepUpCode, stepUp } from 'sdk';

/** Steps the session up on one proof. */
export const useStepUpMutation = () => useMutation({ mutationFn: (body: StepUpData['body']) => stepUp({ body }) });

/** Emails the code that steps the session up. */
export const useSendStepUpCodeMutation = () => useMutation({ mutationFn: () => sendStepUpCode() });

/** Asks at the click whether the session may set a factor up already. */
export const useCheckEnrollStepUpMutation = () => useMutation({ mutationFn: () => getStepUp({ query: { kind: 'enroll' } }) });
