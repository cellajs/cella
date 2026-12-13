// review:flipvanhaaren status:reviewed (2026-12-13, 3c863d99)

import type { BaseProps, JsxEmailComponent } from '../../renderer/types.js';

export interface ContainerProps extends Omit<BaseProps<'table'>, 'align' | 'cellPadding' | 'cellSpacing' | 'width'> {}

/** Outlook before 2013 reads no `max-width`: a table this wide, in pixels, holds the column there. */
const msoWidth = 600;

export const Container: JsxEmailComponent<ContainerProps> = ({ children, style, ...props }) => {
  return (
    <div style={{ tableLayout: 'fixed', width: '100%' }}>
      <div style={{ margin: '0 auto', maxWidth: msoWidth }}>
        <span
          dangerouslySetInnerHTML={{
            __html: `<!--[if mso]><table align="center" width="${msoWidth}" style="border-spacing: 0; width:${msoWidth}px;" role="presentation"><tr><td><![endif]-->`,
          }}
        />
        <table
          align="center"
          width="100%"
          role="presentation"
          cellSpacing="0"
          cellPadding="0"
          border={0}
          {...props}
          style={{ maxWidth: `${msoWidth}px`, ...style }}
        >
          <tbody>
            <tr style={{ width: '100%' }}>
              <td align="center">{children}</td>
            </tr>
          </tbody>
        </table>
        <span dangerouslySetInnerHTML={{ __html: '<!--[if mso]></td></tr></table><![endif]-->' }} />
      </div>
    </div>
  );
};

Container.displayName = 'Container';
