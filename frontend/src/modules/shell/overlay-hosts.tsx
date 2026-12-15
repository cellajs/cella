// review:unreviewed

import { DownAlert } from '~/modules/common/alerter/down-alert';
import { Dialoger } from '~/modules/common/dialoger/dialoger';
import { Dropdowner } from '~/modules/common/dropdowner/dropdowner';
import { Sheeter } from '~/modules/common/sheeter/sheeter';
import { Spotlighter } from '~/modules/common/spotlighter/spotlighter';

/** Every host a page's overlays need; each layout mounts them once. */
export function OverlayHosts() {
  return (
    <>
      <Dialoger />
      <Sheeter />
      <Spotlighter />
      <DownAlert />
      <Dropdowner />
    </>
  );
}
