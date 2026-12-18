import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono } from 'hono';
import { type AppVariables, accessAuthMiddleware } from './auth/access.ts';
import { createMcpServer } from './mcp/server.ts';

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.get('/', (c) => {
  return c.json({
    service: 'microcms-oauth-mcp',
    mcpEndpoint: '/mcp',
    status: 'ok',
  });
});

app.get('/health', (c) => {
  return c.json({ ok: true });
});

app.use('/mcp', accessAuthMiddleware);
app.use('/mcp/*', accessAuthMiddleware);

app.post('/mcp', async (c) => {
  const user = c.get('authUser');
  const server = createMcpServer(c.env, user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});

app.get('/mcp', (c) => {
  c.header('Allow', 'POST, DELETE');
  return c.text(
    'Method Not Allowed: use POST for MCP Streamable HTTP requests.',
    405,
  );
});

app.delete('/mcp', (c) => {
  return c.body(null, 204);
});

export default app;
