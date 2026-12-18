import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AppVariables, accessAuthMiddleware } from './access.ts';

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes =
    typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function createRsaTestKey(kid = 'test-kid-1') {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const publicJwk = (await crypto.subtle.exportKey(
    'jwk',
    keyPair.publicKey,
  )) as JsonWebKey;
  return {
    privateKey: keyPair.privateKey,
    jwks: {
      keys: [{ ...publicJwk, kid, use: 'sig', alg: 'RS256' }],
    },
    kid,
  };
}

async function signJwt(
  privateKey: CryptoKey,
  kid: string,
  payload: Record<string, unknown>,
): Promise<string> {
  const header = base64UrlEncode(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }),
  );
  const body = base64UrlEncode(JSON.stringify(payload));
  const data = new TextEncoder().encode(`${header}.${body}`);
  const sig = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, data),
  );
  return `${header}.${body}.${base64UrlEncode(sig)}`;
}

function makeTestApp() {
  const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();
  app.use('/protected', accessAuthMiddleware);
  app.get('/protected', (c) => c.json({ user: c.get('authUser') }));
  return app;
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ACCESS_TEAM_DOMAIN: 'myteam.cloudflareaccess.com',
    ACCESS_AUD: 'test-aud-tag',
    ALLOWED_EMAILS: '',
    DEV_BYPASS_AUTH: 'false',
    DEV_USER_EMAIL: '',
    MICROCMS_TENANTS_JSON: '[]',
    MICROCMS_API_KEYS_JSON: '{}',
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('accessAuthMiddleware', () => {
  it('supports DEV_BYPASS_AUTH locally and still enforces ALLOWED_EMAILS', async () => {
    const app = makeTestApp();

    const okRes = await app.request(
      '/protected',
      {},
      makeEnv({
        DEV_BYPASS_AUTH: 'true' as Env['DEV_BYPASS_AUTH'],
        DEV_USER_EMAIL: 'Dev@Example.com',
        ALLOWED_EMAILS: 'dev@example.com',
      }),
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      user: { email: 'dev@example.com', sub: 'dev:dev@example.com' },
    });

    const deniedRes = await app.request(
      '/protected',
      {},
      makeEnv({
        DEV_BYPASS_AUTH: 'true' as Env['DEV_BYPASS_AUTH'],
        DEV_USER_EMAIL: 'other@example.com',
        ALLOWED_EMAILS: 'dev@example.com',
      }),
    );
    expect(deniedRes.status).toBe(403);
  });

  it('returns 500 when ACCESS_TEAM_DOMAIN or ACCESS_AUD is missing', async () => {
    const app = makeTestApp();
    const res = await app.request(
      '/protected',
      {},
      makeEnv({ ACCESS_AUD: '' }),
    );
    expect(res.status).toBe(500);
  });

  it('returns 401 when JWT header and cookie are both absent', async () => {
    const app = makeTestApp();
    const res = await app.request('/protected', {}, makeEnv());
    expect(res.status).toBe(401);
  });

  it('verifies valid Cloudflare Access RS256 JWT via header and cookie', async () => {
    const { privateKey, jwks, kid } = await createRsaTestKey();
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(jwks), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const now = Math.floor(Date.now() / 1000);
    const token = await signJwt(privateKey, kid, {
      iss: 'https://myteam.cloudflareaccess.com',
      aud: ['test-aud-tag'],
      email: 'Alice@Example.com',
      sub: 'sub-alice',
      iat: now - 10,
      exp: now + 300,
    });

    const app = makeTestApp();

    const headerRes = await app.request(
      '/protected',
      { headers: { 'Cf-Access-Jwt-Assertion': token } },
      makeEnv({ ALLOWED_EMAILS: 'alice@example.com' }),
    );
    expect(headerRes.status).toBe(200);
    expect(await headerRes.json()).toEqual({
      user: { email: 'alice@example.com', sub: 'sub-alice' },
    });

    const cookieRes = await app.request(
      '/protected',
      { headers: { Cookie: `CF_Authorization=${token}` } },
      makeEnv(),
    );
    expect(cookieRes.status).toBe(200);
  });

  it('rejects JWT with wrong audience, expired token, or disallowed email', async () => {
    const { privateKey, jwks, kid } = await createRsaTestKey();
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify(jwks), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const now = Math.floor(Date.now() / 1000);
    const app = makeTestApp();

    const wrongAudToken = await signJwt(privateKey, kid, {
      iss: 'https://myteam.cloudflareaccess.com',
      aud: ['wrong-aud'],
      email: 'alice@example.com',
      exp: now + 300,
    });
    const wrongAudRes = await app.request(
      '/protected',
      { headers: { 'Cf-Access-Jwt-Assertion': wrongAudToken } },
      makeEnv(),
    );
    expect(wrongAudRes.status).toBe(401);

    const expiredToken = await signJwt(privateKey, kid, {
      iss: 'https://myteam.cloudflareaccess.com',
      aud: ['test-aud-tag'],
      email: 'alice@example.com',
      exp: now - 60,
    });
    const expiredRes = await app.request(
      '/protected',
      { headers: { 'Cf-Access-Jwt-Assertion': expiredToken } },
      makeEnv(),
    );
    expect(expiredRes.status).toBe(401);

    const validToken = await signJwt(privateKey, kid, {
      iss: 'https://myteam.cloudflareaccess.com',
      aud: ['test-aud-tag'],
      email: 'bob@example.com',
      exp: now + 300,
    });
    const forbiddenRes = await app.request(
      '/protected',
      { headers: { 'Cf-Access-Jwt-Assertion': validToken } },
      makeEnv({ ALLOWED_EMAILS: 'alice@example.com' }),
    );
    expect(forbiddenRes.status).toBe(403);
  });
});
