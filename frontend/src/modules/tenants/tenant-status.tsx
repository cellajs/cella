// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { Tenant } from 'sdk';
import { StatusDot, type StatusDotVariant } from '~/modules/common/status-dot';
import { cn } from '~/utils/cn';

export const tenantStatuses = ['active', 'suspended', 'deleted'] as const satisfies readonly Tenant['status'][];

const statusDots: Record<Tenant['status'], StatusDotVariant> = { active: 'success', suspended: 'warning', deleted: 'muted' };

export function TenantStatusDot({ status }: { status: Tenant['status'] }) {
  return <StatusDot variant={statusDots[status]} pulse={false} />;
}

export function TenantStatus({ status }: { status: Tenant['status'] }) {
  const { t } = useTranslation();
  return (
    <span className={cn('flex items-center gap-2', status === 'deleted' && 'text-muted-foreground')}>
      <TenantStatusDot status={status} />
      {t(`c:${status}`)}
    </span>
  );
}
