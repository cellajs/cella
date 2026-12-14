// review:unreviewed

/** A style object sets CSS custom properties (`--name`) next to the standard ones. */
declare module 'react' {
  interface CSSProperties {
    [key: `--${string}`]: string | number | undefined;
  }
}

export {};
