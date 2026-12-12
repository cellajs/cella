<!-- review:flipvanhaaren status:reviewed (2026-12-12, 179aeb66) -->
# shared

Shared configuration, types, permissions, translations and utilities used by all packages.

`config/config.default.ts` holds the full base config. Mode files (`config/config.development.ts`, etc.) provide partial overrides, derived from the default where they only vary it, merged via `mergeDeep` into the exported `appConfig`. To add a mode: add it to `ConfigMode` in `src/config-builder/types.ts`, create the config file in `shared/config/`, and register it in `app-config.ts`. `app-config.ts` refuses an invalid config while it builds `appConfig`, and `config-validation.ts` checks the config against the permission policies.
