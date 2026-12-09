/** A paragraph in the email's typography. */
export const EmailText = ({ style, ...props }: React.ComponentProps<'p'>) => (
  <p {...props} style={{ fontSize: '0.875rem', lineHeight: '1.3rem', margin: '0.5rem 0', ...style }} />
);
