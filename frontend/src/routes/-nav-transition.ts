// review:reviewed by:flipvanhaaren (2026-12-12, aa863c3b)

let hasNavigated = false;

export const setHasNavigated = () => {
  hasNavigated = true;
};

/** False until a navigation in this document: a page load leaves focus where Tab reaches the skip link first. */
export const getHasNavigated = () => hasNavigated;
