import { afterEach, describe, expect, it, vi } from 'vitest';
import app from '../index.ts';

function makeEnv(userEmail = 'editor@example.com'): Env {
  return {
    ACCESS_TEAM_DOMAIN: '',
    ACCESS_AUD: '',
    ALLOWED_EMAILS: '',
    DEV_BYPASS_AUTH: 'true' as Env['DEV_BYPASS_AUTH'],
    DEV_USER_EMAIL: userEmail,
    MICROCMS_TENANTS_JSON: JSON.stringify([
      {
        id: 'blog',
        label: 'Tech Blog',
        description: 'Main blog',
        serviceDomain: 'blog-domain',
        allowedEndpoints: [
          { endpoint: 'posts', description: 'Posts', mode: 'draft-only' },
          { endpoint: 'notices', description: 'Notices', mode: 'read-only' },
          {
            endpoint: 'announcements',
            description: 'Announcements',
            mode: 'publishable',
          },
        ],
      },
      {
        id: 'admin-only',
        label: 'Admin Site',
        description: 'Restricted',
        serviceDomain: 'admin-domain',
        allowedEndpoints: [
          { endpoint: 'pages', description: 'Pages', mode: 'draft-only' },
        ],
        allowedUsers: ['admin@example.com'],
      },
    ]),
    MICROCMS_API_KEYS_JSON: JSON.stringify({
      blog: 'blog-secret-key',
      'admin-only': 'admin-secret-key',
    }),
  };
}

async function mcpRpc(
  env: Env,
  method: string,
  params: Record<string, unknown> = {},
  id = 1,
) {
  const res = await app.request(
    '/mcp',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    },
    env,
  );
  expect(res.status).toBe(200);
  return (await res.json()) as {
    jsonrpc: '2.0';
    id: number;
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MCP HTTP endpoints & tools', () => {
  it('handles /health, GET /mcp (405), and DELETE /mcp (204)', async () => {
    const env = makeEnv();

    const health = await app.request('/health', {}, env);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });

    const getMcp = await app.request('/mcp', { method: 'GET' }, env);
    expect(getMcp.status).toBe(405);

    const delMcp = await app.request('/mcp', { method: 'DELETE' }, env);
    expect(delMcp.status).toBe(204);
  });

  it('lists tools with tenant enum scoped to the authenticated user', async () => {
    const res = await mcpRpc(makeEnv('editor@example.com'), 'tools/list');
    const tools = res.result?.tools as Array<{
      name: string;
      inputSchema: { properties?: { tenant?: { enum?: string[] } } };
    }>;
    expect(tools.map((t) => t.name)).toEqual([
      'list_tenants',
      'get_api_schema',
      'list_contents',
      'list_content_statuses',
      'get_content',
      'create_content',
      'update_content',
    ]);

    const getContentTool = tools.find((t) => t.name === 'get_content');
    expect(getContentTool?.inputSchema.properties?.tenant?.enum).toEqual([
      'blog',
    ]);
  });

  it('list_tenants hides serviceDomain and API keys and filters by user', async () => {
    const res = await mcpRpc(makeEnv('editor@example.com'), 'tools/call', {
      name: 'list_tenants',
      arguments: {},
    });
    const content =
      (res.result?.content as Array<{ text: string }>)[0]?.text ?? '';
    const parsed = JSON.parse(content) as {
      tenants: Array<Record<string, unknown>>;
    };

    expect(parsed.tenants).toHaveLength(1);
    expect(parsed.tenants[0]?.id).toBe('blog');
    expect(parsed.tenants[0]?.serviceDomain).toBeUndefined();
    expect(content).not.toContain('blog-secret-key');
    expect(content).not.toContain('admin-only');
  });

  it('create_content and update_content default to status=draft and use POST/PATCH', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => {
        return new Response(JSON.stringify({ id: 'post-1' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      });

    const env = makeEnv();

    const createRes = await mcpRpc(env, 'tools/call', {
      name: 'create_content',
      arguments: {
        tenant: 'blog',
        endpoint: 'posts',
        body: { title: 'Hello' },
      },
    });
    expect(createRes.result?.isError).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [createUrl, createInit] = fetchMock.mock.calls[0]!;
    expect(String(createUrl)).toBe(
      'https://blog-domain.microcms.io/api/v1/posts?status=draft',
    );
    expect(createInit?.method).toBe('POST');

    const updateRes = await mcpRpc(env, 'tools/call', {
      name: 'update_content',
      arguments: {
        tenant: 'blog',
        endpoint: 'posts',
        contentId: 'post-1',
        body: { title: 'Updated' },
      },
    });
    expect(updateRes.result?.isError).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [updateUrl, updateInit] = fetchMock.mock.calls[1]!;
    expect(String(updateUrl)).toBe(
      'https://blog-domain.microcms.io/api/v1/posts/post-1?status=draft',
    );
    expect(updateInit?.method).toBe('PATCH');
  });

  it('enforces read-only, draft-only, and publishable write policies', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: 'ann-1' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const env = makeEnv();

    // read-only endpoint rejects writes
    const roRes = await mcpRpc(env, 'tools/call', {
      name: 'create_content',
      arguments: {
        tenant: 'blog',
        endpoint: 'notices',
        body: { title: 'Nope' },
      },
    });
    expect(roRes.result?.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    // draft-only endpoint rejects status="publish"
    const draftOnlyRes = await mcpRpc(env, 'tools/call', {
      name: 'create_content',
      arguments: {
        tenant: 'blog',
        endpoint: 'posts',
        body: { title: 'Nope' },
        status: 'publish',
      },
    });
    expect(draftOnlyRes.result?.isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    // publishable endpoint allows status="publish" without ?status=draft
    const pubRes = await mcpRpc(env, 'tools/call', {
      name: 'create_content',
      arguments: {
        tenant: 'blog',
        endpoint: 'announcements',
        body: { title: 'Live' },
        status: 'publish',
      },
    });
    expect(pubRes.result?.isError).toBeFalsy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://blog-domain.microcms.io/api/v1/announcements',
    );
  });

  it('calls Management API for get_api_schema and Content API for get_content', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('microcms-management.io')) {
          return new Response(
            JSON.stringify({ apiFields: [{ fieldId: 'title', kind: 'text' }] }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        }
        return new Response(JSON.stringify({ id: 'post-1', title: 'Hello' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      });

    const env = makeEnv();

    const schemaRes = await mcpRpc(env, 'tools/call', {
      name: 'get_api_schema',
      arguments: { tenant: 'blog', endpoint: 'posts' },
    });
    expect(schemaRes.result?.isError).toBeFalsy();
    expect(String(fetchMock.mock.calls[0]![0])).toBe(
      'https://blog-domain.microcms-management.io/api/v1/apis/posts',
    );

    const contentRes = await mcpRpc(env, 'tools/call', {
      name: 'get_content',
      arguments: {
        tenant: 'blog',
        endpoint: 'posts',
        contentId: 'post-1',
        draftKey: 'dk-1',
      },
    });
    expect(contentRes.result?.isError).toBeFalsy();
    expect(String(fetchMock.mock.calls[1]![0])).toBe(
      'https://blog-domain.microcms.io/api/v1/posts/post-1?draftKey=dk-1',
    );
  });
});
