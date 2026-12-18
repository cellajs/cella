// review:unreviewed

/** A key an input method still handles, as the Enter that picks a word; Safari ends the composition first and keeps key code 229. */
export const isComposingKey = ({ isComposing, keyCode }: KeyboardEvent) => isComposing || keyCode === 229;
