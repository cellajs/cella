// review:unreviewed

import type { ReactNode } from 'react';

interface TileConfirmProps {
  title: ReactNode;
  children: ReactNode;
}

export function TileConfirm({ title, children }: TileConfirmProps) {
  return (
    <div className="intent-destructive soft-bg soft-border flex w-full flex-col gap-3 rounded-md border p-3">
      <p className="text-sm">{title}</p>
      {children}
    </div>
  );
}
