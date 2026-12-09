import { Text as JsxText } from './primitives';

/** `Text` with its default style (14px font, 24px line height, 16px margin) swapped for the email's typography. */
export const EmailText = ({ style, ...props }: React.ComponentProps<typeof JsxText>) => (
  <JsxText disableDefaultStyle style={{ fontSize: '0.875rem', lineHeight: '1.3rem', margin: '0.5rem 0', ...style }} {...props} />
);
