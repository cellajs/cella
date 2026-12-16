// review:unreviewed

import { Button, type ButtonProps } from '~/modules/ui/button';

export function InlineLinkButton(props: Omit<ButtonProps, 'variant' | 'size' | 'className'>) {
  return <Button variant="link" size="auto" className="text-[length:inherit]" {...props} />;
}
