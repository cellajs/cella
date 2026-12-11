// review status:unreviewed

import type { ComponentProps } from 'react';
import { Button } from '~/modules/ui/button';

export function InlineLinkButton(props: Omit<ComponentProps<typeof Button>, 'variant' | 'size' | 'className'>) {
  return <Button variant="link" size="auto" className="text-[length:inherit]" {...props} />;
}
