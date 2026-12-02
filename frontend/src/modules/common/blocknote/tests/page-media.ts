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
};

/** Every address matching `matching` that a media element of the page document is given from now on, each a request; empty the list to start over. */
export const watchPageMedia = (matching: RegExp): string[] => {
  if (!pattern) install();
  pattern = matching;
  return recorded;
};
