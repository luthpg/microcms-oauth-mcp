import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'microcms-oauth-mcp',
    compatibilityDate: '2026-12-18',
    workersDev: false,
    previewUrls: false,
    entrypoint,
    env: {
      // All deployment-specific / sensitive values are injected via Cloudflare Secrets (or .dev.vars locally)
      ACCESS_TEAM_DOMAIN: bindings.secret(),
      ACCESS_AUD: bindings.secret(),
      ALLOWED_EMAILS: bindings.secret(),
      // Local dev only: unset in production (defaults to off); set "true" in local .dev.vars
      DEV_BYPASS_AUTH: bindings.secret(),
      DEV_USER_EMAIL: bindings.secret(),
      // JSON array of TenantConfig objects (keeps serviceDomains and user lists out of git)
      MICROCMS_TENANTS_JSON: bindings.secret(),
      // JSON object mapping tenant id -> X-MICROCMS-API-KEY
      MICROCMS_API_KEYS_JSON: bindings.secret(),
    },
  },
});
