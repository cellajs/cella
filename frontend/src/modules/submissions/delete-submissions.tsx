// review:unreviewed

import type { Submission } from 'sdk';
import { DeleteItems, type DeleteItemsProps } from '~/modules/common/confirm/delete-items';
import { useDeleteSubmissionMutation } from '~/modules/submissions/query';

interface DeleteSubmissionsProps extends Pick<DeleteItemsProps<Submission, Submission[]>, 'onDeleted'> {
  submissions: Submission[];
}

export function DeleteSubmissions({ submissions, ...props }: DeleteSubmissionsProps) {
  const mutation = useDeleteSubmissionMutation();
  return <DeleteItems items={submissions} mutation={mutation} toVariables={(items) => items} resource="c:submission" {...props} />;
}
