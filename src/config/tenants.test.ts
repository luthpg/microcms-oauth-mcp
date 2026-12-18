import { describe, expect, it } from 'vitest';
import {
  getAccessibleTenants,
  loadTenants,
  resolveTenantApiKey,
  resolveTenantEndpoint,
} from './tenants.ts';

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com',
    ACCESS_AUD: 'aud-123',
    ALLOWED_EMAILS: '',
    DEV_BYPASS_AUTH: 'false',
    DEV_USER_EMAIL: '',
    MICROCMS_TENANTS_JSON: JSON.stringify([
      {
        id: 'corp',
        description: 'Corporate site',
        serviceDomain: 'corp-domain',
        allowedEndpoints: [
          { endpoint: 'news', description: 'News', mode: 'read-only' },
          { endpoint: 'blogs', description: 'Blogs' }, // defaults to draft-only
        ],
      },
      {
        id: 'secret-proj',
        label: 'Secret Project',
        description: 'Restricted tenant',
        serviceDomain: 'secret-domain',
        allowedEndpoints: [
          {
            endpoint: 'articles',
            description: 'Articles',
            mode: 'publishable',
          },
        ],
        allowedUsers: ['Admin@Example.com'],
      },
    ]),
    MICROCMS_API_KEYS_JSON: JSON.stringify({
      corp: 'corp-key-123',
      'secret-proj': 'secret-key-456',
    }),
    ...overrides,
  };
}

describe('tenants config', () => {
  it('loads valid MICROCMS_TENANTS_JSON with sensible defaults', () => {
    const tenants = loadTenants(makeEnv());
    expect(tenants).toHaveLength(2);
    expect(tenants[0]?.label).toBe('corp');
    expect(tenants[0]?.allowedEndpoints[1]?.mode).toBe('draft-only');
    expect(tenants[1]?.label).toBe('Secret Project');
  });

  it('rejects missing or malformed MICROCMS_TENANTS_JSON', () => {
    expect(() => loadTenants(makeEnv({ MICROCMS_TENANTS_JSON: '' }))).toThrow(
      /MICROCMS_TENANTS_JSON is not set/,
    );
    expect(() =>
      loadTenants(makeEnv({ MICROCMS_TENANTS_JSON: '{bad json' })),
    ).toThrow(/not valid JSON/);
    expect(() =>
      loadTenants(makeEnv({ MICROCMS_TENANTS_JSON: '{}' })),
    ).toThrow();
  });

  it('filters tenants by allowedUsers case-insensitively', () => {
    const env = makeEnv();
    expect(
      getAccessibleTenants(env, 'user@example.com').map((t) => t.id),
    ).toEqual(['corp']);
    expect(
      getAccessibleTenants(env, 'admin@example.com').map((t) => t.id),
    ).toEqual(['corp', 'secret-proj']);
  });

  it('resolves allowlisted tenant + endpoint and rejects unauthorized or unlisted ones', () => {
    const env = makeEnv();
    const resolved = resolveTenantEndpoint(
      env,
      'user@example.com',
      'corp',
      'blogs',
    );
    expect(resolved.tenant.serviceDomain).toBe('corp-domain');
    expect(resolved.endpoint.mode).toBe('draft-only');

    expect(() =>
      resolveTenantEndpoint(env, 'user@example.com', 'secret-proj', 'articles'),
    ).toThrow(/not configured or not accessible/);

    expect(() =>
      resolveTenantEndpoint(env, 'user@example.com', 'corp', 'unlisted'),
    ).toThrow(/not allowlisted/);
  });

  it('resolves tenant API key and rejects missing key or invalid JSON', () => {
    const env = makeEnv();
    expect(resolveTenantApiKey(env, 'corp')).toBe('corp-key-123');
    expect(() => resolveTenantApiKey(env, 'unknown')).toThrow(/not configured/);
    expect(() =>
      resolveTenantApiKey(makeEnv({ MICROCMS_API_KEYS_JSON: '' }), 'corp'),
    ).toThrow(/not set/);
    expect(() =>
      resolveTenantApiKey(
        makeEnv({ MICROCMS_API_KEYS_JSON: '{invalid' }),
        'corp',
      ),
    ).toThrow(/not valid JSON/);
  });
});
