// review:reviewed by:flipvanhaaren (2026-12-16, 2544ec1d)

import { ChevronUpIcon, CircleQuestionMarkIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

interface HelpToggleProps {
  open: boolean;
  onToggle: () => void;
  className?: string;
  tabIndex?: number;
}

export function HelpToggle({ open, onToggle, className, tabIndex }: HelpToggleProps) {
  const { t } = useTranslation();

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-micro"
      aria-label={t('c:help')}
      aria-expanded={open}
      tabIndex={tabIndex}
      onClick={onToggle}
      press={false}
      className={cn('text-muted-foreground focus-visible:text-foreground', className)}
    >
      <HelpToggleIcon open={open} />
    </Button>
  );
}

export function HelpToggleIcon({ open, className }: { open: boolean; className?: string }) {
  return (
    <span data-slot="help-toggle-icon" className={cn('relative size-4 shrink-0', className)}>
      <CircleQuestionMarkIcon
        className={cn('absolute inset-0 transition-all duration-200 motion-reduce:transition-none', open && 'rotate-90 opacity-0')}
      />
      <ChevronUpIcon className={cn('absolute inset-0 transition-all duration-200 motion-reduce:transition-none', !open && '-rotate-90 opacity-0')} />
    </span>
  );
}

interface HelpCollapseProps {
  open: boolean;
  children: ReactNode;
}

export function HelpCollapse({ open, children }: HelpCollapseProps) {
  return (
    <div
      data-slot="help-collapse"
      className={cn(
        'grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none',
        open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr] *:invisible *:opacity-0',
      )}
    >
      <div className="text-muted-foreground overflow-hidden text-sm transition-[opacity,visibility] duration-200 motion-reduce:transition-none">
        {children}
      </div>
    </div>
  );
}

interface HelpTextProps {
  children: ReactNode;
  content: ReactNode;
  className?: string;
  action?: ReactNode;
  tabIndex?: number;
}

export function HelpText({ content, children, className, action, tabIndex }: HelpTextProps) {
  const [open, setOpen] = useState(false);

  return (
    <div data-slot="help-text" className={cn('flex flex-col', className)}>
      <div className="flex items-center gap-2">
        {children}
        <HelpToggle open={open} onToggle={() => setOpen((prev) => !prev)} tabIndex={tabIndex} className="-my-1" />
        {action && <div className="ml-auto">{action}</div>}
      </div>
      <HelpCollapse open={open}>{content}</HelpCollapse>
    </div>
  );
}
