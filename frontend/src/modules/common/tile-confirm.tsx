// review status:unreviewed

import type { ReactNode } from 'react';

export function TileConfirm({ question, children }: { question: ReactNode; children: ReactNode }) {
  return (
    <div className="intent-destructive soft-bg soft-border flex w-full flex-col gap-3 rounded-md border p-3">
      <p className="text-sm">{question}</p>
      {children}
    </div>
  );
}
