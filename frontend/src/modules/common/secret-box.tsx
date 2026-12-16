// review:unreviewed

import { CodeCopyButton } from '~/modules/common/code-copy-button';

export function SecretBox({ value }: { value: string }) {
  return (
    <div className="bg-background flex items-center gap-2 rounded-lg border border-dashed py-1 pr-1 pl-3 font-mono text-sm">
      <div className="min-w-0 grow break-all select-all">{value}</div>
      <CodeCopyButton value={value} variant="ghost" size="icon" className="shrink-0" />
    </div>
  );
}
