import { z } from 'zod';

export const endpointWriteModeSchema = z.enum([
  'read-only',
  'draft-only',
  'publishable',
]);
export type EndpointWriteMode = z.infer<typeof endpointWriteModeSchema>;

export const endpointConfigSchema = z.object({
  endpoint: z.string().trim().min(1),
  description: z.string().default(''),
  mode: endpointWriteModeSchema.default('draft-only'),
});
export type EndpointConfig = z.infer<typeof endpointConfigSchema>;

export const tenantConfigSchema = z
  .object({
    id: z.string().trim().min(1),
    label: z.string().trim().optional(),
    description: z.string().default(''),
    serviceDomain: z.string().trim().min(1),
    allowedEndpoints: z.array(endpointConfigSchema),
    allowedUsers: z.array(z.string().trim().min(1)).optional(),
  })
  .transform((t) => ({
    ...t,
    label: t.label && t.label.length > 0 ? t.label : t.id,
  }));
export type TenantConfig = z.infer<typeof tenantConfigSchema>;

const tenantsArraySchema = z.array(tenantConfigSchema);
const apiKeysMapSchema = z.record(z.string(), z.string().trim().min(1));

/**
 * Loads tenant definitions from `MICROCMS_TENANTS_JSON` (Cloudflare Secret / .dev.vars)
 * so service domains, endpoint structures, and user allowlists never live in a public repo.
 */
export function loadTenants(env: Env): TenantConfig[] {
  const raw = env.MICROCMS_TENANTS_JSON;
  if (!raw || raw.trim() === '') {
    throw new Error(
      'Server misconfiguration: MICROCMS_TENANTS_JSON is not set.',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      'Server misconfiguration: MICROCMS_TENANTS_JSON is not valid JSON.',
    );
  }

  return tenantsArraySchema.parse(parsed);
}

export function getAccessibleTenants(
  env: Env,
  userEmail: string,
): TenantConfig[] {
  const normalized = userEmail.trim().toLowerCase();
  return loadTenants(env).filter((tenant) => {
    if (!tenant.allowedUsers || tenant.allowedUsers.length === 0) {
      return true;
    }
    return tenant.allowedUsers.some((u) => u.toLowerCase() === normalized);
  });
}

export function resolveTenantEndpoint(
  env: Env,
  userEmail: string,
  tenantId: string,
  endpointName: string,
): { tenant: TenantConfig; endpoint: EndpointConfig } {
  const accessible = getAccessibleTenants(env, userEmail);
  const tenant = accessible.find((t) => t.id === tenantId);
  if (!tenant) {
    throw new Error(
      `Tenant "${tenantId}" is not configured or not accessible for this user.`,
    );
  }
  const endpoint = tenant.allowedEndpoints.find(
    (e) => e.endpoint === endpointName,
  );
  if (!endpoint) {
    throw new Error(
      `Endpoint "${endpointName}" is not allowlisted for tenant "${tenantId}".`,
    );
  }
  return { tenant, endpoint };
}

export function resolveTenantApiKey(env: Env, tenantId: string): string {
  const raw = env.MICROCMS_API_KEYS_JSON;
  if (!raw || raw.trim() === '') {
    throw new Error(
      'Server misconfiguration: MICROCMS_API_KEYS_JSON secret is not set.',
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      'Server misconfiguration: MICROCMS_API_KEYS_JSON is not valid JSON.',
    );
  }

  const keys = apiKeysMapSchema.parse(parsed);
  const key = keys[tenantId];
  if (!key) {
    throw new Error(
      `API key for tenant "${tenantId}" is not configured in MICROCMS_API_KEYS_JSON.`,
    );
  }
  return key;
}
