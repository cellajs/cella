// review status:unreviewed

export function EditorStatus({ text }: { text: string }) {
  return (
    <p role="status" className="text-muted-foreground mb-2 text-sm">
      {text}
    </p>
  );
}
