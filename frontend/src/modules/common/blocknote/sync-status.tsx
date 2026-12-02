/** One line above the description saying why it is read-only, or what happens to its edits. */
export function SyncStatus({ text }: { text: string }) {
  return (
    <p role="status" className="text-muted-foreground mb-2 text-sm">
      {text}
    </p>
  );
}
