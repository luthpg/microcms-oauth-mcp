import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { verifyWithJwks } from 'hono/jwt';

export interface AuthUser {
  email: string;
  sub: string;
}

export interface AppVariables {
  authUser: AuthUser;
}

function normalizeTeamDomain(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

function isEmailAllowed(
  email: string,
  allowlistCsv: string | undefined,
): boolean {
  if (!allowlistCsv || allowlistCsv.trim() === '') {
    return true;
  }
  const allowed = allowlistCsv
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return allowed.length === 0 || allowed.includes(email.toLowerCase());
}

export const accessAuthMiddleware: MiddlewareHandler<{
  Bindings: Env;
  Variables: AppVariables;
}> = async (c, next) => {
  // Explicit local development bypass (loaded from .dev.vars locally; not a required prod secret)
  const rawEnv = c.env as unknown as Record<string, string | undefined>;
  if (String(rawEnv.DEV_BYPASS_AUTH ?? '').trim().toLowerCase() === 'true') {
    const devEmail = (rawEnv.DEV_USER_EMAIL || 'dev@localhost')
      .trim()
      .toLowerCase();
    if (!isEmailAllowed(devEmail, c.env.ALLOWED_EMAILS)) {
      return c.json({ error: 'Forbidden: user not in ALLOWED_EMAILS' }, 403);
    }
    c.set('authUser', { email: devEmail, sub: `dev:${devEmail}` });
    await next();
    return;
  }

  const teamDomain = normalizeTeamDomain(c.env.ACCESS_TEAM_DOMAIN || '');
  const expectedAud = (c.env.ACCESS_AUD || '').trim();

  if (!teamDomain || !expectedAud) {
    return c.json(
      {
        error:
          'Server misconfiguration: ACCESS_TEAM_DOMAIN and ACCESS_AUD must be configured.',
      },
      500,
    );
  }

  const jwt =
    c.req.header('Cf-Access-Jwt-Assertion') ?? getCookie(c, 'CF_Authorization');
  if (!jwt) {
    return c.json(
      { error: 'Unauthorized: missing Cloudflare Access JWT' },
      401,
    );
  }

  let payload: Record<string, unknown>;
  try {
    payload = await verifyWithJwks(jwt, {
      jwks_uri: `https://${teamDomain}/cdn-cgi/access/certs`,
      allowedAlgorithms: ['RS256'],
      verification: {
        iss: `https://${teamDomain}`,
        aud: expectedAud,
      },
    });
  } catch (err) {
    const reason =
      err instanceof Error ? err.message : 'JWT verification failed';
    console.warn(JSON.stringify({ event: 'auth_failed', reason }));
    return c.json({ error: `Unauthorized: ${reason}` }, 401);
  }

  const email =
    typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  if (!email) {
    return c.json({ error: 'Unauthorized: JWT missing email claim' }, 401);
  }

  if (!isEmailAllowed(email, c.env.ALLOWED_EMAILS)) {
    console.warn(JSON.stringify({ event: 'auth_forbidden', email }));
    return c.json({ error: 'Forbidden: user not allowed' }, 403);
  }

  const sub = typeof payload.sub === 'string' ? payload.sub : email;
  c.set('authUser', { email, sub });
  await next();
};
