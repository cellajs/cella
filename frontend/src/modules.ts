// review status:unreviewed

/** Runs every module's `defineFrontendModule`, app-owned ones included; lazy-load heavy UI inside renderers. */
import.meta.glob('./modules/*/*-module.{ts,tsx}', { eager: true });
