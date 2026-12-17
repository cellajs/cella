// review:unreviewed

/** Replaces `base[from, to)` with `tokens`; an insertion has `from === to`. */
export interface Hunk {
  from: number;
  to: number;
  tokens: string[];
}

/** Table cells above which the changed middle counts as one hunk: a full comparison would hold the server up. */
const maxComparisons = 25_000_000;

/** The changes that turn `base` into `next`, in order, from their longest common subsequence. */
export function diffTokens(base: string[], next: string[]): Hunk[] {
  let head = 0;
  while (head < base.length && head < next.length && base[head] === next[head]) head++;
  let tail = 0;
  while (tail < base.length - head && tail < next.length - head && base[base.length - 1 - tail] === next[next.length - 1 - tail]) tail++;

  const a = base.slice(head, base.length - tail);
  const b = next.slice(head, next.length - tail);
  if (!a.length && !b.length) return [];
  if (!a.length || !b.length || a.length * b.length > maxComparisons) return [{ from: head, to: head + a.length, tokens: b }];

  // lengths[i * width + j]: the longest common subsequence of a[i..] and b[j..]
  const width = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i * width + j] =
        a[i] === b[j] ? lengths[(i + 1) * width + j + 1] + 1 : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
    }
  }

  const hunks: Hunk[] = [];
  let open: Hunk | undefined;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      open = undefined;
      i++;
      j++;
      continue;
    }
    if (!open) {
      open = { from: head + i, to: head + i, tokens: [] };
      hunks.push(open);
    }
    if (j < b.length && (i === a.length || lengths[i * width + j + 1] >= lengths[(i + 1) * width + j])) open.tokens.push(b[j++]);
    else open.to = head + ++i;
  }
  return hunks;
}
