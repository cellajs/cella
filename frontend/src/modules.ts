// review:flipvanhaaren status:reviewed (2026-12-12, f5a66542)

/** Runs every module's `defineFrontendModule`, app-owned ones included; lazy-load heavy UI inside renderers. */
import.meta.glob('./modules/*/*-module.{ts,tsx}', { eager: true });
