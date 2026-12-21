<!-- review:reviewed by:flipvanhaaren (2026-12-12, 179aeb66) -->
# shared

Shared configuration, types, permissions, translations, and utilities used across all packages.

`config/config.default.ts` defines the base config. Mode files (`config/config.development.ts`, etc.) supply partial overrides merged via `mergeDeep` into `appConfig`. To add a mode, add it to `ConfigMode` in `src/config-builder/types.ts`, create its file in `shared/config/`, and register it in `app-config.ts`. `app-config.ts` rejects invalid configs while building `appConfig`, and `config-validation.ts` validates config against permission policies.
