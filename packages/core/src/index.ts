// ============================================================
// @elysia-stack/core — Public API
// ============================================================

export { defineApp, AppState, type AppOptions, type AppHandle, type AppContainer } from './application.js'
export { defineModule, sortModules, type AppModule } from './module.js'
export { defineProvider, type ProviderDef } from './provider.js'
export {
  loadConfig,
  loadConfigSync,
  deepMerge,
  ConfigValidationError,
  ServerConfigSchema,
  type AppConfig,
  type ServerConfig,
  type DefaultScopeInputs,
  type ConfigLoadOptions,
  type ConfigResult,
} from './config.js'
