// review status:unreviewed

export type ModulePackage = 'backend' | 'frontend';

/** A module's manifest; the cella CLI never merges an `app` module. */
export interface ModuleConfig {
  name: string;
  maintainer: 'cella' | 'app';
  description: string;
  packages: ModulePackage[];
  /** The module's operations drop from the generated docs and search, but stay in openapi.json and the SDK. */
  hidden?: boolean;
}

const modules: ModuleConfig[] = [];
const listeners: ((config: ModuleConfig) => void)[] = [];

/** Records a module's manifest and hands it to every listener. */
export const registerModule = (config: ModuleConfig) => {
  modules.push(config);
  listeners.forEach((listener) => {
    listener(config);
  });
};

/** Calls `listener` for every module, those registered before it included. */
export const onModuleRegister = (listener: (config: ModuleConfig) => void) => {
  listeners.push(listener);
  modules.forEach(listener);
};
