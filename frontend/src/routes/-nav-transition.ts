// review:reviewed by:flipvanhaaren (2026-12-12, aa863c3b)

let hasNavigated = false;

export const setHasNavigated = () => {
  hasNavigated = true;
};

/** False until a navigation in this document: a page load leaves focus where Tab reaches the skip link first. */
export const getHasNavigated = () => hasNavigated;

let isForward = true;

export const setIsForward = (forward: boolean) => {
  isForward = forward;
};

/** False after a step through the browser's history: the router then restores the scroll as soon as the page rendered. */
export const getIsForward = () => isForward;
