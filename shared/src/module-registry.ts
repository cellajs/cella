// review:reviewed by:flipvanhaaren (2026-12-27, 8639072e)

type ModulePackage = 'backend' | 'frontend';

/** A module's manifest; the cella CLI never merges an `app` module. */
export interface ModuleConfig {
  name: string;
  maintainer: 'cella' | 'app';
  description: string;
  packages: ModulePackage[];
  /** The module's operations drop from the generated docs and search, but stay in openapi.json and the SDK. */
  hidden?: boolean;
}
