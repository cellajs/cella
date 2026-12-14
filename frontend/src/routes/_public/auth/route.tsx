// review:flipvanhaaren status:reviewed (2026-12-14, 17547db2)

import { createFileRoute } from '@tanstack/react-router';
import { AuthLayout } from '~/modules/auth/auth-layout';

export const Route = createFileRoute('/_public/auth')({ component: AuthLayout });
