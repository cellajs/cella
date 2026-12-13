// review:flipvanhaaren status:reviewed (2026-12-13, 1bdd27bd)

import { appConfig } from 'shared';
import type { BaseProps, JsxEmailComponent } from '../../renderer/types.js';

type RootProps = BaseProps<'a'>;

export interface LinkProps extends RootProps {}

export const Link: JsxEmailComponent<LinkProps> = ({ style, target, ...props }) => (
  <a {...props} target={target} style={{ color: appConfig.theme.email.link, textDecoration: 'none', ...style }} />
);

Link.displayName = 'Link';
