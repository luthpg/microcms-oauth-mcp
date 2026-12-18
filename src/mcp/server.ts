import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AuthUser } from '../auth/access.ts';
import {
  getAccessibleTenants,
  resolveTenantApiKey,
  resolveTenantEndpoint,
} from '../config/tenants.ts';
import { MicroCmsClient } from '../microcms/client.ts';

function jsonResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(message: string) {
  return {
    content: [{ type: 'text' as const, text: message }],
    isError: true,
  };
}

function tenantFieldSchema(env: Env, user: AuthUser) {
  let tenantIds: string[] = [];
  try {
    tenantIds = getAccessibleTenants(env, user.email).map((t) => t.id);
  } catch {
    tenantIds = [];
  }

  if (tenantIds.length > 0) {
    return z
      .enum(tenantIds as [string, ...string[]])
      .describe('Target tenant alias (from list_tenants).');
  }
  return z.string().min(1).describe('Target tenant alias (from list_tenants).');
}

export function createMcpServer(env: Env, user: AuthUser): McpServer {
  const server = new McpServer(
    {
      name: 'microcms-oauth-mcp',
      version: '0.1.0',
    },
    {
      instructions:
        'Call list_tenants first to inspect available microCMS tenants and allowed API endpoints, then call get_api_schema before creating or updating content. Writes default to draft status.',
    },
  );

  const tenantSchema = tenantFieldSchema(env, user);
  const endpointSchema = z
    .string()
    .min(1)
    .describe('Allowlisted API endpoint name.');

  const resolveClient = (tenantId: string, endpointName: string) => {
    const { tenant, endpoint } = resolveTenantEndpoint(
      env,
      user.email,
      tenantId,
      endpointName,
    );
    const apiKey = resolveTenantApiKey(env, tenant.id);
    return {
      tenant,
      endpoint,
      client: new MicroCmsClient(tenant.serviceDomain, apiKey),
    };
  };

  server.registerTool(
    'list_tenants',
    {
      description:
        'List all microCMS tenants, their descriptions, allowlisted API endpoints, and write permissions (read-only / draft-only / publishable) accessible to the current user.',
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async () => {
      try {
        const tenants = getAccessibleTenants(env, user.email).map((t) => ({
          id: t.id,
          label: t.label,
          description: t.description,
          allowedEndpoints: t.allowedEndpoints,
        }));
        return jsonResult({ user: user.email, tenants });
      } catch (err) {
        return errorResult(
          err instanceof Error ? err.message : 'Failed to list tenants',
        );
      }
    },
  );

  server.registerTool(
    'get_api_schema',
    {
      description:
        'Fetch the microCMS API field schema (fieldId, kind, required, etc.) via Management API. Call this before creating or updating content.',
      inputSchema: {
        tenant: tenantSchema,
        endpoint: endpointSchema,
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ tenant: tenantId, endpoint: endpointName }) => {
      try {
        const { tenant, endpoint, client } = resolveClient(
          tenantId,
          endpointName,
        );
        const schema = await client.getApiSchema(endpoint.endpoint);
        return jsonResult({
          tenant: tenant.id,
          endpoint: endpoint.endpoint,
          mode: endpoint.mode,
          schema,
        });
      } catch (err) {
        return errorResult(
          err instanceof Error ? err.message : 'Failed to fetch API schema',
        );
      }
    },
  );

  server.registerTool(
    'list_contents',
    {
      description:
        'List contents from a microCMS Content API endpoint. Supports search (q), filters, orders, fields projection, limit (1-50, default 10), and offset.',
      inputSchema: {
        tenant: tenantSchema,
        endpoint: endpointSchema,
        q: z.string().optional().describe('Full-text search query.'),
        filters: z.string().optional().describe('microCMS filter expression.'),
        orders: z
          .string()
          .optional()
          .describe('Sort order (e.g. "-updatedAt").'),
        fields: z
          .string()
          .optional()
          .describe('Comma-separated field IDs to return.'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe('Max items (default 10).'),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Pagination offset.'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({
      tenant: tenantId,
      endpoint: endpointName,
      q,
      filters,
      orders,
      fields,
      limit,
      offset,
    }) => {
      try {
        const { tenant, endpoint, client } = resolveClient(
          tenantId,
          endpointName,
        );
        const data = await client.listContents(endpoint.endpoint, {
          q,
          filters,
          orders,
          fields,
          limit,
          offset,
        });
        return jsonResult({
          tenant: tenant.id,
          endpoint: endpoint.endpoint,
          data,
        });
      } catch (err) {
        return errorResult(
          err instanceof Error ? err.message : 'Failed to list contents',
        );
      }
    },
  );

  server.registerTool(
    'list_content_statuses',
    {
      description:
        'List content metadata (id, status such as PUBLISH/DRAFT/CLOSED, draftKey, timestamps) via microCMS Management API.',
      inputSchema: {
        tenant: tenantSchema,
        endpoint: endpointSchema,
        limit: z
          .number()
          .int()
          .min(1)
          .max(100)
          .optional()
          .describe('Max items (default 20).'),
        offset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Pagination offset.'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({ tenant: tenantId, endpoint: endpointName, limit, offset }) => {
      try {
        const { tenant, endpoint, client } = resolveClient(
          tenantId,
          endpointName,
        );
        const data = await client.listContentStatuses(endpoint.endpoint, {
          limit,
          offset,
        });
        return jsonResult({
          tenant: tenant.id,
          endpoint: endpoint.endpoint,
          data,
        });
      } catch (err) {
        return errorResult(
          err instanceof Error
            ? err.message
            : 'Failed to list content statuses',
        );
      }
    },
  );

  server.registerTool(
    'get_content',
    {
      description:
        'Fetch a single microCMS content item by contentId. Pass draftKey to read a draft.',
      inputSchema: {
        tenant: tenantSchema,
        endpoint: endpointSchema,
        contentId: z.string().min(1).describe('microCMS content ID.'),
        draftKey: z
          .string()
          .optional()
          .describe('Optional draftKey for reading a draft.'),
        fields: z
          .string()
          .optional()
          .describe('Optional comma-separated field IDs.'),
        depth: z
          .union([z.literal(1), z.literal(2), z.literal(3)])
          .optional()
          .describe('Reference depth (1-3).'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({
      tenant: tenantId,
      endpoint: endpointName,
      contentId,
      draftKey,
      fields,
      depth,
    }) => {
      try {
        const { tenant, endpoint, client } = resolveClient(
          tenantId,
          endpointName,
        );
        const data = await client.getContent(endpoint.endpoint, contentId, {
          draftKey,
          fields,
          depth,
        });
        return jsonResult({
          tenant: tenant.id,
          endpoint: endpoint.endpoint,
          contentId,
          dashboardUrl: client.dashboardUrl(endpoint.endpoint, contentId),
          data,
        });
      } catch (err) {
        return errorResult(
          err instanceof Error ? err.message : 'Failed to fetch content',
        );
      }
    },
  );

  server.registerTool(
    'create_content',
    {
      description:
        'Create a new microCMS content item. Defaults to status="draft". Only endpoints configured as "publishable" accept status="publish".',
      inputSchema: {
        tenant: tenantSchema,
        endpoint: endpointSchema,
        body: z
          .record(z.string(), z.unknown())
          .describe('JSON payload matching the endpoint schema.'),
        status: z
          .enum(['draft', 'publish'])
          .default('draft')
          .describe('Target status (default: "draft").'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
      },
    },
    async ({ tenant: tenantId, endpoint: endpointName, body, status }) => {
      const startedAt = Date.now();
      try {
        const { tenant, endpoint, client } = resolveClient(
          tenantId,
          endpointName,
        );
        if (endpoint.mode === 'read-only') {
          throw new Error(
            `Write rejected: "${endpoint.endpoint}" on "${tenant.id}" is read-only.`,
          );
        }
        if (status === 'publish' && endpoint.mode !== 'publishable') {
          throw new Error(
            `Publish rejected: "${endpoint.endpoint}" on "${tenant.id}" only allows draft writes.`,
          );
        }
        const created = await client.createContent(endpoint.endpoint, body, {
          status,
        });
        console.info(
          JSON.stringify({
            event: 'mcp_write',
            tool: 'create_content',
            user: user.email,
            tenant: tenant.id,
            endpoint: endpoint.endpoint,
            contentId: created.id,
            status,
            durationMs: Date.now() - startedAt,
          }),
        );
        return jsonResult({
          ok: true,
          action: 'created',
          tenant: tenant.id,
          endpoint: endpoint.endpoint,
          contentId: created.id,
          status,
          dashboardUrl: client.dashboardUrl(endpoint.endpoint, created.id),
        });
      } catch (err) {
        return errorResult(
          err instanceof Error ? err.message : 'Failed to create content',
        );
      }
    },
  );

  server.registerTool(
    'update_content',
    {
      description:
        'Partially update an existing microCMS content item via PATCH (preserves unspecified fields). Defaults to status="draft". Only "publishable" endpoints accept status="publish".',
      inputSchema: {
        tenant: tenantSchema,
        endpoint: endpointSchema,
        contentId: z.string().min(1).describe('Target microCMS content ID.'),
        body: z
          .record(z.string(), z.unknown())
          .describe('Partial JSON payload of fields to update.'),
        status: z
          .enum(['draft', 'publish'])
          .default('draft')
          .describe('Target status (default: "draft").'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
    },
    async ({
      tenant: tenantId,
      endpoint: endpointName,
      contentId,
      body,
      status,
    }) => {
      const startedAt = Date.now();
      try {
        const { tenant, endpoint, client } = resolveClient(
          tenantId,
          endpointName,
        );
        if (endpoint.mode === 'read-only') {
          throw new Error(
            `Write rejected: "${endpoint.endpoint}" on "${tenant.id}" is read-only.`,
          );
        }
        if (status === 'publish' && endpoint.mode !== 'publishable') {
          throw new Error(
            `Publish rejected: "${endpoint.endpoint}" on "${tenant.id}" only allows draft writes.`,
          );
        }
        const updated = await client.updateContent(
          endpoint.endpoint,
          contentId,
          body,
          { status },
        );
        console.info(
          JSON.stringify({
            event: 'mcp_write',
            tool: 'update_content',
            user: user.email,
            tenant: tenant.id,
            endpoint: endpoint.endpoint,
            contentId: updated.id,
            status,
            durationMs: Date.now() - startedAt,
          }),
        );
        return jsonResult({
          ok: true,
          action: 'updated',
          tenant: tenant.id,
          endpoint: endpoint.endpoint,
          contentId: updated.id,
          status,
          dashboardUrl: client.dashboardUrl(endpoint.endpoint, updated.id),
        });
      } catch (err) {
        return errorResult(
          err instanceof Error ? err.message : 'Failed to update content',
        );
      }
    },
  );

  return server;
}
