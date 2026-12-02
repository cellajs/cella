const recorded: string[] = [];
let pattern: RegExp | undefined;

// A media element of the page fetches its address as soon as it has one, shown or not, in a container or not
const notice = (element: Element, value: string) => {
  if (element.ownerDocument === document && /^(IMG|VIDEO|AUDIO|SOURCE)$/.test(element.tagName) && pattern?.test(value)) recorded.push(value);
};

const install = () => {
  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (this: Element, name: string, value: string) {
    setAttribute.call(this, name, value);
    if (/^src(set)?$/i.test(name)) notice(this, String(value));
  };
  for (const media of [HTMLImageElement, HTMLMediaElement, HTMLSourceElement]) {
    const src = Object.getOwnPropertyDescriptor(media.prototype, 'src');
    Object.defineProperty(media.prototype, 'src', {
      ...src,
      set(this: Element, value: string) {
        src?.set?.call(this, value);
        notice(this, String(value));
      },
    });
  }
  const innerHtml = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  Object.defineProperty(Element.prototype, 'innerHTML', {
    ...innerHtml,
    set(this: Element, value: string) {
      innerHtml?.set?.call(this, value);
      for (const element of this.querySelectorAll('img, video, audio, source')) notice(element, element.getAttribute('src') ?? '');
    },
  });
  // A media element a parse made in a document of its own fetches once a node of the page takes it in
  const insertions: [object, string[]][] = [
    [Node.prototype, ['appendChild', 'insertBefore', 'replaceChild']],
    [Element.prototype, ['append', 'prepend', 'after', 'before', 'replaceWith', 'insertAdjacentElement']],
  ];
  for (const [prototype, names] of insertions)
    for (const name of names) {
      const insert = Reflect.get(prototype, name);
      Reflect.set(prototype, name, function (this: Node, ...args: unknown[]) {
        const adopted = (name === 'insertAdjacentElement' ? [args[1]] : args).flatMap((node) =>
          node instanceof Element && node.ownerDocument !== document ? [node, ...node.querySelectorAll('img, video, audio, source')] : [],
        );
        const result = insert.apply(this, args);
        for (const element of adopted) notice(element, element.getAttribute('src') ?? '');
        return result;
      });
    }
};

/** Every address matching `matching` that a media element of the page document is given from now on, each a request; empty the list to start over. */
export const watchPageMedia = (matching: RegExp): string[] => {
  if (!pattern) install();
  pattern = matching;
  return recorded;
};
