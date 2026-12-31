// review:unreviewed

/** The text an element or one around it cuts, and the element that cuts it. */
export function findCutText(target: Element) {
  for (let element = target.closest<HTMLElement>('*:not(svg, svg *)'); element; element = element.parentElement) {
    if (isCut(element)) return cutText(element);
  }
  return null;
}

/** The first text cut inside an element, or by it. */
export function findCutTextIn(root: HTMLElement) {
  for (const element of [root, ...root.querySelectorAll<HTMLElement>('*:not(svg, svg *)')]) {
    const cut = isCut(element) ? cutText(element) : null;
    if (cut?.text) return cut;
  }
  return null;
}

// A middle cut splits its text over two boxes: the whole text sits on their parent (MiddleCut)
function cutText(element: HTMLElement) {
  const middleCut = element.closest<HTMLElement>('[data-whole-text]');
  // biome-ignore lint/performance/useDomNodeTextContent: the title repeats the rendered text, without visually hidden parts
  return middleCut ? { element: middleCut, text: middleCut.dataset.wholeText } : { element, text: element.innerText.trim() };
}

function isCut(element: Element) {
  if (element.matches('[data-whole-text]')) return [...element.children].some(isCut);
  const style = getComputedStyle(element);
  if (style.textOverflow === 'ellipsis' && element.scrollWidth > element.clientWidth) return true;
  return style.webkitLineClamp !== 'none' && element.scrollHeight > element.clientHeight;
}
