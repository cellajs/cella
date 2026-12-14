// review:flipvanhaaren status:reviewed (2026-12-14, e47dd2a6)

import { createFileRoute } from '@tanstack/react-router';
import i18n from 'i18next';
import { zRedeemLinkTokenPath } from 'sdk/zod.gen';
import { ConfirmLinkPage } from '~/modules/auth/confirm-link-page';
import { pageHead } from '~/utils/app-title';

export const Route = createFileRoute('/_public/auth/confirm-link/$kind')({
  params: { parse: (params) => ({ kind: zRedeemLinkTokenPath.shape.kind.catch('invitation').parse(params.kind) }) },
  head: () => pageHead(i18n.t('c:confirm_invitation_link')),
  component: ConfirmLinkPage,
});
