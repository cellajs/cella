// review:unreviewed

import { createFileRoute } from '@tanstack/react-router';
import { linkCodeBeforeLoad } from '~/modules/entities/route-logic';

/** The app page of a short link `/+{linkCode}`; forwards to the page of the row that holds the code. */
export const Route = createFileRoute('/_app/link/$code')({
  beforeLoad: ({ params }) => linkCodeBeforeLoad(params.code),
  pendingMs: 0,
});
